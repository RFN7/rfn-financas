#!/usr/bin/env python3
"""Fase 5.4: coleta semanal de documentos oficiais PÚBLICOS para a busca do assistente.

Roda no GitHub Actions (.github/workflows/docs.yml). Fontes, todas abertas e sem token:
  - CVM (dados abertos IPE): fatos relevantes, comunicados, avisos e proventos das AÇÕES da Watchlist;
  - B3 Fundos.NET: fatos relevantes, comunicados, rendimentos e relatório gerencial dos FUNDOS IMOBILIÁRIOS da Watchlist;
  - Banco Central: as últimas atas do Copom.

Cada documento vira texto, é cortado em trechos (com a página) e vai para a mktingest, que calcula os
embeddings e grava em docs.*. Documento que já existe não é baixado de novo. Nada pessoal passa por aqui:
da Watchlist só chegam os códigos dos ativos.

Uso: python3 -I scripts/docs_coleta.py [--seco] [--limite N]
  --seco     baixa e corta, mas não envia (mostra o resumo)
  --limite N no máximo N documentos novos nesta rodada (padrão 80; o resto fica para a próxima)
  --minutos M para de enviar depois de M minutos (padrão 35; o GitHub encerra o job em 45) e registra a rodada
Testes: tests/py/test_docs_coleta.py (sem rede).
"""
import csv, datetime as dt, hashlib, http.client, io, json, os, re, ssl, sys, time, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET

FN_URL = "https://lckyrmhlrvuprkbqapez.supabase.co/functions/v1/mktingest"
IPE_URL = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/IPE/DADOS/ipe_cia_aberta_{ano}.zip"
FII_URL = "https://dados.cvm.gov.br/dados/FII/DOC/INF_MENSAL/DADOS/inf_mensal_fii_{ano}.zip"
FNET_LISTA = ("https://fnet.bmfbovespa.com.br/fnet/publico/pesquisarGerenciadorDocumentosDados"
              "?d=1&s=0&l=100&o%5B0%5D%5BdataEntrega%5D=desc&cnpjFundo={cnpj}")
FNET_DOC = "https://fnet.bmfbovespa.com.br/fnet/publico/downloadDocumento?id={id}"
FNET_VER = "https://fnet.bmfbovespa.com.br/fnet/publico/exibirDocumento?id={id}"
COPOM_LISTA = "https://www.bcb.gov.br/api/servico/sitebcb/atascopom/ultimas?quantidade={n}&filtro="
BCB = "https://www.bcb.gov.br"

JANELA_DIAS = 180          # documentos de empresas/fundos dos últimos 6 meses
ATAS_COPOM = 4             # últimas atas
MAX_TRECHOS = 60           # documento longo: só os primeiros 60 trechos (o resto fica no link)
TAM_TRECHO = 1100          # caracteres por trecho (cabe folgado no limite de 4000 do banco)
UA = "Mozilla/5.0 (RFN Financas; coleta semanal de documentos publicos)"

CATS_CVM = {"Fato Relevante", "Comunicado ao Mercado", "Aviso aos Acionistas", "Relatório Proventos"}
CATS_FNET = {"Fato Relevante", "Comunicado ao Mercado", "Aviso aos Cotistas - Estruturado", "Aviso aos Cotistas"}
TIPOS_FNET_RELATORIO = {"Relatório Gerencial"}   # da categoria "Relatórios", só o gerencial


# ---------------------------------------------------------------- texto e trechos (testado)

def limpar(t):
    t = (t or "").replace(" ", " ").replace("­", "")
    t = re.sub(r"-\n(?=[a-zà-ú])", "", t)        # palavra hifenizada na quebra de linha
    t = re.sub(r"[ \t\r\f\v]+", " ", t)
    t = re.sub(r"\s*\n\s*", "\n", t)
    return juntar_numeros(t.strip())


MESES_RE = "janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro"


def juntar_numeros(t):
    """Conserta números que a extração do PDF separou com espaço: "R$ 0, 23172427" -> "R$ 0,23172427",
    "2 2 de fevereiro" -> "22 de fevereiro", "1 . 234,56" -> "1.234,56". Lista "1, 2 e 3" fica como está
    (vírgula seguida de espaço e de UM dígito só não é decimal quebrado)."""
    t = re.sub(r"(R\$ ?\d{1,3}) ?([.,]) (?=\d{2})", r"\1\2", t)          # R$ 15, 30 / R$ 0, 2317
    t = re.sub(r"(?<!\d)(\d{1,3}) ?([.,]) (?=\d{3,})", r"\1\2", t)       # 0, 23172427 / 1 . 234
    # (lista "10, 20 e 30" e "2025, 2026" não são juntadas)
    t = re.sub(r"(\d) ([.,])(?=\d)", r"\1\2", t)
    t = re.sub(r"\b([0-3]) ([0-9])(?= de (?:" + MESES_RE + r")\b)", r"\1\2", t, flags=re.I)
    return t


def cortar(paginas, tam=TAM_TRECHO, minimo=60):
    """paginas: lista de textos (1 por página). Devolve [(pagina, texto)] com trechos de até ~tam caracteres,
    quebrando em fim de frase, e repetindo a última frase no trecho seguinte (contexto)."""
    out = []
    for npag, bruto in enumerate(paginas, start=1):
        txt = re.sub(r"\s+", " ", limpar(bruto))
        if not txt:
            continue
        frases = [f.strip() for f in re.split(r"(?<=[.!?;:])\s+(?=[A-ZÀ-Ú0-9“\"(•–-])", txt) if f.strip()]
        atual, ultima = "", ""
        for f in frases:
            while len(f) > tam:                      # frase gigante (tabela): corta no espaço
                corte = f.rfind(" ", 0, tam)
                corte = corte if corte > tam // 2 else tam
                if atual:
                    out.append((npag, atual)); atual = ""
                out.append((npag, f[:corte].strip())); f = f[corte:].strip()
            if atual and len(atual) + 1 + len(f) > tam:
                out.append((npag, atual))
                atual = (ultima + " " + f).strip() if len(ultima) + len(f) < tam else f
            else:
                atual = (atual + " " + f).strip()
            ultima = f
        if atual:
            out.append((npag, atual))
    return [(p, t) for p, t in out if len(t) >= minimo]


def hash_texto(paginas):
    return hashlib.sha256("\n".join(paginas).encode("utf-8")).hexdigest()


def fnet_rendimentos(xml_bytes, ticker):
    """Aviso aos Cotistas estruturado (XML) -> frases dos rendimentos DESTE ticker (sem nome de pessoa)."""
    raiz = ET.fromstring(xml_bytes)
    nomef = (raiz.findtext(".//DadosGerais/NomeFundo") or "").strip()
    linhas = []
    for p in raiz.iter("Provento"):
        if (p.findtext("CodNegociacao") or "").strip() != ticker:
            continue
        for tag, rot in (("Rendimento", "Rendimento"), ("Amortizacao", "Amortização")):
            for r in p.iter(tag):
                v = (r.findtext("ValorProvento") or r.findtext("ValorProventoCota") or "").strip()
                if not v:
                    continue
                partes = [f"{rot} de {ticker} ({nomef}): R$ {v.replace('.', ',')} por cota"]
                for t, n in (("DataBase", "data-base"), ("DataPagamento", "pagamento")):
                    d = (r.findtext(t) or "").strip()
                    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d):
                        partes.append(f"{n} {d[8:10]}/{d[5:7]}/{d[0:4]}")
                per = (r.findtext("PeriodoReferencia") or "").strip()
                if per:
                    partes.append(f"referente a {per}")
                isento = (r.findtext("RendimentoIsentoIR") or "").strip()
                if isento:
                    partes.append("isento de IR" if isento.lower().startswith("s") else "não isento de IR")
                linhas.append(", ".join(partes) + ".")
    return linhas


def filtrar_ipe(linhas, cnpj_ticker, desde):
    """Linhas do CSV IPE -> documentos das empresas acompanhadas, nas categorias úteis, desde a data."""
    out = []
    for r in linhas:
        tk = cnpj_ticker.get(r.get("CNPJ_Companhia"))
        if not tk or r.get("Categoria") not in CATS_CVM:
            continue
        if (r.get("Data_Entrega") or "") < desde or not (r.get("Link_Download") or "").startswith("https://www.rad.cvm.gov.br/"):
            continue
        chave = re.sub(r"[^A-Za-z0-9._-]", "", r.get("Protocolo_Entrega") or "")[:80]
        if not chave:
            continue
        assunto = (r.get("Assunto") or "").strip() or (r.get("Tipo") or "").strip() or (r.get("Especie") or "").strip()
        out.append({
            "fonte": "cvm", "chave": chave, "versao": int(r.get("Versao") or 1), "ticker": tk,
            "emissor": (r.get("Nome_Companhia") or tk).strip()[:120], "categoria": r["Categoria"][:120],
            "titulo": (f"{r['Categoria']}: {assunto}" if assunto else r["Categoria"])[:300],
            "data_doc": r["Data_Entrega"][:10], "url": r["Link_Download"],
        })
    # mesmo protocolo em várias versões: fica só a maior (as antigas viram "substituído" no banco)
    maior = {}
    for d in out:
        if d["chave"] not in maior or d["versao"] > maior[d["chave"]]["versao"]:
            maior[d["chave"]] = d
    return sorted(maior.values(), key=lambda d: d["data_doc"], reverse=True)


def cnpj_fii(linhas_geral, ticker):
    """Cadastro mensal de FII da CVM -> CNPJ (só dígitos) do fundo cujo ISIN tem a raiz do ticker (HGLG11 -> BRHGLGCTF...)."""
    raiz = ticker[:4]
    for r in linhas_geral:
        isin = (r.get("Codigo_ISIN") or "").strip()
        if len(isin) == 12 and isin[2:6] == raiz and isin[6:9] == "CTF":
            return re.sub(r"\D", "", r.get("CNPJ_Fundo_Classe") or "") or None
    return None


def copom_meta(item):
    """Item da API de atas do Copom -> metadados do documento."""
    tit = (item.get("Titulo") or "").strip()
    m = re.match(r"(\d+)", tit)
    if not m or not (item.get("Url") or "").startswith("/"):
        return None
    return {
        "fonte": "copom", "chave": f"copom-{m.group(1)}", "versao": 1, "ticker": None,
        "emissor": "Banco Central do Brasil (Copom)", "categoria": "Ata do Copom",
        "titulo": f"Ata do Copom - {tit}"[:300], "data_doc": (item.get("DataReferencia") or "")[:10],
        "url": BCB + item["Url"],
    }


# ---------------------------------------------------------------- rede

def baixar(url, tentativas=3, timeout=90):
    ultimo = None
    for k in range(tentativas):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                try:
                    return r.read()
                except http.client.IncompleteRead as e:   # o RAD da CVM às vezes fecha a conexão no fim
                    if e.partial and e.partial[:5] == b"%PDF-":
                        return e.partial
                    raise
        except (OSError, http.client.HTTPException, ssl.SSLError) as e:
            ultimo = e
            time.sleep(3 * (k + 1))
    raise RuntimeError(f"falha ao baixar {urllib.parse.urlsplit(url).netloc}: {ultimo}")


def csv_do_zip(conteudo, prefixo):
    with zipfile.ZipFile(io.BytesIO(conteudo)) as z:
        nome = next(n for n in z.namelist() if n.startswith(prefixo))
        return list(csv.DictReader(io.TextIOWrapper(z.open(nome), encoding="latin-1"), delimiter=";"))


def paginas_pdf(conteudo):
    from pypdf import PdfReader   # só na coleta (no CI de testes não precisa)
    leitor = PdfReader(io.BytesIO(conteudo))
    return [(p.extract_text() or "") for p in leitor.pages]


def paginas_de(conteudo):
    """Bytes de um documento -> textos por página. PDF, PDF dentro de zip, ou HTML/texto simples."""
    if conteudo[:5] == b"%PDF-":
        return paginas_pdf(conteudo)
    if conteudo[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(conteudo)) as z:
            pdfs = [n for n in z.namelist() if n.lower().endswith(".pdf")]
            return paginas_pdf(z.read(pdfs[0])) if pdfs else []
    txt = conteudo.decode("utf-8", errors="replace")
    if "<" in txt[:200]:
        txt = re.sub(r"(?is)<(script|style).*?</\1>", " ", txt)
        txt = re.sub(r"<[^>]+>", " ", txt)
    return [txt]


def enviar(token, corpo, tentativas=2):
    dados = json.dumps(corpo, ensure_ascii=False).encode("utf-8")
    for k in range(tentativas):
        req = urllib.request.Request(FN_URL, data=dados, method="POST",
                                     headers={"Content-Type": "application/json", "x-rfn-device": token})
        try:
            with urllib.request.urlopen(req, timeout=150) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", errors="replace")[:300]
            if e.code == 429 and k + 1 < tentativas:
                time.sleep(65)                       # cota por minuto do Gemini
                continue
            raise RuntimeError(f"mktingest {e.code}: {msg}")
    raise RuntimeError("mktingest sem resposta")


# ---------------------------------------------------------------- coleta

def candidatos(plano, hoje, log):
    """Lista de (metadados, função que baixa o conteúdo e devolve páginas) ainda não conhecidos."""
    conhecidos = set(plano.get("conhecidos") or [])
    fnet_vigentes = set(plano.get("fnet_vigentes") or [])
    desde = (hoje - dt.timedelta(days=JANELA_DIAS)).isoformat()
    alvos = plano.get("alvos") or []
    acoes = {a["cnpj"]: a["ticker"] for a in alvos if a.get("cnpj")}
    fiis = [a["ticker"] for a in alvos if not a.get("cnpj") and re.fullmatch(r"[A-Z]{4}11", a["ticker"])]
    novos, inativos, erros = [], [], []

    def novo(meta):
        return f"{meta['fonte']}:{meta['chave']}:{meta['versao']}" not in conhecidos

    # 1) CVM (ações)
    if acoes:
        try:
            linhas = []
            for ano in sorted({hoje.year, (hoje - dt.timedelta(days=JANELA_DIAS)).year}):
                linhas += csv_do_zip(baixar(IPE_URL.format(ano=ano)), "ipe_cia_aberta")
            docs = filtrar_ipe(linhas, acoes, desde)
            log(f"CVM: {len(docs)} documentos na janela, {sum(novo(d) for d in docs)} novos")
            novos += [(d, (lambda u=d["url"]: paginas_de(baixar(u)))) for d in docs if novo(d)]
        except Exception as e:  # noqa: BLE001 - uma fonte fora do ar não para as outras
            erros.append(f"CVM: {e}")

    # 2) Fundos.NET (FII)
    if fiis:
        try:
            geral = []
            for ano in (hoje.year, hoje.year - 1):
                try:
                    geral = csv_do_zip(baixar(FII_URL.format(ano=ano)), "inf_mensal_fii_geral")
                    if geral:
                        break
                except Exception:  # noqa: BLE001
                    continue
            for tk in fiis:
                cnpj = cnpj_fii(geral, tk)
                if not cnpj:
                    erros.append(f"{tk}: fundo não encontrado no cadastro da CVM")
                    continue
                lista = json.loads(baixar(FNET_LISTA.format(cnpj=cnpj))).get("data") or []
                n0 = len(novos)
                for x in lista:
                    iid = str(x.get("id") or "")
                    if not re.fullmatch(r"\d{1,12}", iid):
                        continue
                    if x.get("situacaoDocumento") != "A":
                        if iid in fnet_vigentes:
                            inativos.append(iid)
                        continue
                    cat = (x.get("categoriaDocumento") or "").strip()
                    tipo = (x.get("tipoDocumento") or "").strip()
                    if cat not in CATS_FNET and not (cat == "Relatórios" and tipo in TIPOS_FNET_RELATORIO):
                        continue
                    d_ent = x.get("dataEntrega") or ""
                    m = re.match(r"(\d{2})/(\d{2})/(\d{4})", d_ent)
                    if not m:
                        continue
                    data_doc = f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
                    if data_doc < desde:
                        continue
                    meta = {
                        "fonte": "fnet", "chave": iid, "versao": int(x.get("versao") or 1), "ticker": tk,
                        "emissor": (x.get("descricaoFundo") or tk).strip()[:120], "categoria": cat[:120],
                        "titulo": (f"{cat}: {tipo}" if tipo else cat)[:300], "data_doc": data_doc,
                        "url": FNET_VER.format(id=iid),
                    }
                    if not novo(meta):
                        continue
                    if "Estruturado" in cat:
                        fn = (lambda i=iid, t=tk: ["\n".join(fnet_rendimentos(baixar(FNET_DOC.format(id=i)), t))])
                    else:
                        fn = (lambda i=iid: paginas_de(baixar(FNET_DOC.format(id=i))))
                    novos.append((meta, fn))
                log(f"Fundos.NET {tk}: {len(novos) - n0} novos")
        except Exception as e:  # noqa: BLE001
            erros.append(f"Fundos.NET: {e}")

    # 3) Atas do Copom
    try:
        itens = json.loads(baixar(COPOM_LISTA.format(n=ATAS_COPOM))).get("conteudo") or []
        metas = [m for m in (copom_meta(i) for i in itens) if m and re.fullmatch(r"\d{4}-\d{2}-\d{2}", m["data_doc"])]
        log(f"Copom: {len(metas)} atas, {sum(novo(m) for m in metas)} novas")
        novos += [(m, (lambda u=m["url"]: paginas_de(baixar(u)))) for m in metas if novo(m)]
    except Exception as e:  # noqa: BLE001
        erros.append(f"Copom: {e}")
    return novos, inativos, erros


def main(argv):
    seco = "--seco" in argv
    limite = int(argv[argv.index("--limite") + 1]) if "--limite" in argv else 80
    prazo = time.monotonic() + 60 * (float(argv[argv.index("--minutos") + 1]) if "--minutos" in argv else 35)
    token = os.environ.get("RFN_MKT_TOKEN", "")
    if not token:
        print("RFN_MKT_TOKEN ausente", file=sys.stderr)
        return 2
    hoje = dt.date.today()
    plano = enviar(token, {"fonte": "docs_plano"})
    print(f"Ativos acompanhados: {', '.join(a['ticker'] for a in plano.get('alvos') or []) or 'nenhum'}")
    novos, inativos, erros = candidatos(plano, hoje, print)
    novos.sort(key=lambda par: par[0]["data_doc"], reverse=True)   # mais recentes primeiro
    gravados, falhas, enviados, feitos = 0, [], 0, 0
    for meta, obter in novos[:limite]:
        if time.monotonic() > prazo:
            print("tempo da rodada esgotado; o resto fica para a próxima")
            break
        feitos += 1
        rotulo = f"{meta['ticker'] or 'Copom'} {meta['data_doc']} {meta['titulo'][:60]}"
        try:
            paginas = [limpar(p) for p in obter()]
            trechos = cortar(paginas)[:MAX_TRECHOS]
            if not trechos:
                falhas.append(f"{rotulo}: sem texto (documento escaneado?)")
                continue
            doc = dict(meta, hash=hash_texto(paginas), paginas=len(paginas))
            corpo = {"fonte": "docs", "documento": doc,
                     "trechos": [{"ordem": i, "pagina": p, "texto": t} for i, (p, t) in enumerate(trechos)]}
            if seco:
                print(f"[seco] {rotulo}: {len(paginas)} pág, {len(trechos)} trechos")
                continue
            enviados += 1
            r = enviar(token, corpo)
            if r.get("ja_existia"):
                print(f"já existia: {rotulo}")
            else:
                gravados += 1
                print(f"gravado: {rotulo} ({r.get('trechos')} trechos)")
            time.sleep(max(2.0, len(trechos) * 0.6))   # respeita a cota por minuto do Gemini
        except Exception as e:  # noqa: BLE001
            falhas.append(f"{rotulo}: {str(e)[:160]}")
    for f in falhas:
        print("FALHA", f)
    for e in erros:
        print("ERRO DE FONTE", e)
    resto = max(0, len(novos) - feitos)
    if resto:
        print(f"{resto} documentos ficam para a próxima rodada")
    if seco:
        return 0
    ok = not erros and len(falhas) <= max(2, enviados // 3)
    resumo = "; ".join(erros + falhas)[:500] or None
    print(json.dumps(enviar(token, {"fonte": "docs_fim", "ok": ok, "gravados": gravados,
                                    "fnet_inativos": inativos, "erro": resumo}), ensure_ascii=False))
    print(f"Resumo: {gravados} gravados, {len(falhas)} falhas, {len(erros)} fontes com erro")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
