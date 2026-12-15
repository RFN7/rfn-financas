#!/usr/bin/env python3
"""Fase 4.6: fundamentos das empresas a partir das demonstrações oficiais (DFP) da CVM.

Roda no GitHub Actions (.github/workflows/cvm.yml). Baixa os dados abertos da CVM (DFP do ano atual e do anterior,
e o FCA com os códigos de negociação), extrai as contas de cada empresa e calcula indicadores que não dependem do
preço (LPA, VPA, ROE, margem líquida, dívida líquida/EBITDA). P/L e P/VP são feitos no banco com o fechamento do dia.

Regra: cada conta é lida pelo código E pela descrição do plano de contas da CVM. Se o modelo da empresa não tiver
a conta (bancos e seguradoras usam outro modelo), o valor fica vazio; nunca é estimado.
Só biblioteca padrão. Testes: tests/py/test_cvm_fundamentos.py (balanços reais da WEG e do Banco do Brasil).
"""
import csv, datetime as dt, io, json, os, re, sys, urllib.request, zipfile

DFP_URL = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/DFP/DADOS/dfp_cia_aberta_{ano}.zip"
FCA_URL = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/FCA/DADOS/fca_cia_aberta_{ano}.zip"
FN_URL = "https://lckyrmhlrvuprkbqapez.supabase.co/functions/v1/mktingest"
ESCALA = {"MIL": 1000, "UNIDADE": 1}
DEMOS = ("DRE", "BPA", "BPP", "DVA")


def _num(s):
    return float(s) if s not in (None, "") else None


def conta(linhas, codigo, padrao_desc):
    """Valor (já na escala de reais) da conta com este código cuja descrição casa com o padrão; senão None."""
    for r in linhas:
        if r["CD_CONTA"] == codigo and re.search(padrao_desc, r["DS_CONTA"], re.I):
            return _num(r["VL_CONTA"]) * ESCALA.get(r["ESCALA_MOEDA"], 1)
    return None


def _filhos(linhas, pai):
    return [r for r in linhas if re.fullmatch(re.escape(pai) + r"\.\d\d", r["CD_CONTA"])]


def extrair(dem):
    """dem: {"DRE": [linhas], "BPA": [...], "BPP": [...], "DVA": [...]} só do último exercício de UMA empresa."""
    dre, bpa, bpp, dva = (dem.get(k, []) for k in DEMOS)
    out = {}
    out["receita"] = conta(dre, "3.01", r"^Receita de Venda de Bens")
    out["ebit"] = conta(dre, "3.05", r"^Resultado Antes do Resultado Financeiro")

    # Lucro do período: conta 3.XX cuja descrição é o lucro/prejuízo final; a parte da controladora é o filho .01.
    lucro = lucro_ctrl = None
    for r in dre:
        if re.fullmatch(r"3\.\d\d", r["CD_CONTA"]) and re.search(r"^Lucro.{0,4}Preju[ií]zo.*(Per[ií]odo|Exerc[ií]cio)", r["DS_CONTA"], re.I):
            lucro = _num(r["VL_CONTA"]) * ESCALA.get(r["ESCALA_MOEDA"], 1)
            for f in _filhos(dre, r["CD_CONTA"]):
                if re.search(r"Controladora", f["DS_CONTA"], re.I) and not re.search(r"n[ãa]o controlador", f["DS_CONTA"], re.I):
                    lucro_ctrl = _num(f["VL_CONTA"]) * ESCALA.get(f["ESCALA_MOEDA"], 1)
    out["lucro"] = lucro
    out["lucro_controladora"] = lucro_ctrl if lucro_ctrl is not None else lucro

    # Patrimônio líquido: conta 2.XX "Patrimônio Líquido..."; controladora = filho "Atribuído ao Controlador"
    # ou total menos o filho "Não Controladores".
    pl = pl_ctrl = None
    for r in bpp:
        if re.fullmatch(r"2\.\d\d", r["CD_CONTA"]) and re.search(r"^Patrim[ôo]nio L[íi]quido", r["DS_CONTA"], re.I):
            pl = _num(r["VL_CONTA"]) * ESCALA.get(r["ESCALA_MOEDA"], 1)
            nao_ctrl = ctrl = None
            for f in _filhos(bpp, r["CD_CONTA"]):
                v = _num(f["VL_CONTA"]) * ESCALA.get(f["ESCALA_MOEDA"], 1)
                if re.search(r"n[ãa]o controlador", f["DS_CONTA"], re.I):
                    nao_ctrl = v
                elif re.search(r"Atribu[íi]do ao Controlador", f["DS_CONTA"], re.I):
                    ctrl = v
            pl_ctrl = ctrl if ctrl is not None else (pl - nao_ctrl if nao_ctrl is not None else pl)
            break
    out["pl"] = pl
    out["pl_controladora"] = pl_ctrl

    out["ativo_total"] = conta(bpa, "1", r"^Ativo Total")
    emp_cp = conta(bpp, "2.01.04", r"^Empr[ée]stimos e Financiamentos")
    emp_lp = conta(bpp, "2.02.01", r"^Empr[ée]stimos e Financiamentos")
    caixa = conta(bpa, "1.01.01", r"^Caixa e Equivalentes")
    aplic = conta(bpa, "1.01.02", r"^Aplica[çc][õo]es Financeiras")
    out["divida_bruta"] = emp_cp + emp_lp if emp_cp is not None and emp_lp is not None else None
    out["caixa"] = caixa + (aplic or 0) if caixa is not None else None
    da = conta(dva, "7.04.01", r"^Deprecia[çc][ãa]o")
    out["da"] = abs(da) if da is not None else None
    return out


PVP_MIN, PVP_MAX = 0.1, 50.0


def conferir_acoes(acoes, pl_controladora, preco):
    """A CVM não diz se a quantidade de ações veio em unidades ou em milhares (Vale e Itaú, por ex., informam em
    milhares). Confere com o preço: preço ÷ (PL ÷ ações) precisa dar um P/VP entre 0,1 e 50. Essa faixa cobre
    500 vezes, então as hipóteses "unidade" e "milhar" (1000 vezes de diferença) nunca passam as duas.
    Devolve (ações em unidades, conferido). Sem preço ou com PL ≤ 0 não dá para conferir."""
    if not acoes or not preco or preco <= 0 or not pl_controladora or pl_controladora <= 0:
        return acoes, False
    for fator in (1, 1000):
        pvp = preco / (pl_controladora / (acoes * fator))
        if PVP_MIN <= pvp <= PVP_MAX:
            return acoes * fator, True
    return acoes, False


def indicadores(f, acoes):
    """Indicadores que não dependem do preço. f = saída de extrair(); acoes = ações em circulação (sem tesouraria)."""
    def div(a, b):
        return a / b if a is not None and b not in (None, 0) else None
    lpa = div(f.get("lucro_controladora"), acoes)
    vpa = div(f.get("pl_controladora"), acoes)
    roe = div(f.get("lucro_controladora"), f.get("pl_controladora")) if (f.get("pl_controladora") or 0) > 0 else None
    margem = div(f.get("lucro"), f.get("receita")) if (f.get("receita") or 0) > 0 else None
    ebitda = f["ebit"] + f["da"] if f.get("ebit") is not None and f.get("da") is not None else None
    dl = f["divida_bruta"] - f["caixa"] if f.get("divida_bruta") is not None and f.get("caixa") is not None else None
    dl_ebitda = div(dl, ebitda) if ebitda and ebitda > 0 else None
    return {"lpa": lpa, "vpa": vpa, "roe": roe, "margem_liquida": margem, "ebitda": ebitda,
            "divida_liquida": dl, "dl_ebitda": dl_ebitda}


def _csv(z, nome):
    for n in z.namelist():
        if n.lower() == nome.lower():
            return csv.DictReader(io.TextIOWrapper(z.open(n), encoding="latin-1"), delimiter=";")
    return iter(())


def ler_dfp(conteudo_zip, ano):
    """Empresas de um arquivo DFP: {cnpj: {nome, dt_refer, versao, demonstracao, contas, acoes}}."""
    z = zipfile.ZipFile(io.BytesIO(conteudo_zip))
    emp = {}
    for tipo in ("con", "ind"):
        for d in DEMOS:
            for r in _csv(z, f"dfp_cia_aberta_{d}_{tipo}_{ano}.csv"):
                if r["ORDEM_EXERC"] not in ("ÚLTIMO", "ULTIMO"):
                    continue
                e = emp.setdefault(r["CNPJ_CIA"], {"nome": r["DENOM_CIA"], "tipos": {}})
                chave = (r["DT_REFER"], int(r["VERSAO"]))
                e["tipos"].setdefault(tipo, {}).setdefault(chave, {}).setdefault(d, []).append(r)
    acoes = {}
    for r in _csv(z, f"dfp_cia_aberta_composicao_capital_{ano}.csv"):
        chave = (r["DT_REFER"], int(r["VERSAO"]))
        tot, tes = _num(r["QT_ACAO_TOTAL_CAP_INTEGR"]), _num(r["QT_ACAO_TOTAL_TESOURO"]) or 0
        if tot:
            acoes.setdefault(r["CNPJ_CIA"], {})[chave] = tot - tes
    out = {}
    for cnpj, e in emp.items():
        tipo = "con" if "con" in e["tipos"] and any("DRE" in v for v in e["tipos"]["con"].values()) else "ind"
        if tipo not in e["tipos"]:
            continue
        chave = max(e["tipos"][tipo])            # documento mais recente, maior versão
        q = acoes.get(cnpj, {})
        qa = q.get(chave) or (q[max(q)] if q else None)
        out[cnpj] = {"nome": e["nome"], "dt_refer": chave[0], "versao": chave[1],
                     "demonstracao": "consolidado" if tipo == "con" else "individual",
                     "contas": extrair(e["tipos"][tipo][chave]), "acoes": qa}
    return out


def ler_tickers(conteudo_zip, ano):
    """Códigos de negociação de ações (ON/PN) ativos na bolsa: [{ticker, cnpj}]."""
    z = zipfile.ZipFile(io.BytesIO(conteudo_zip))
    vistos, out = set(), []
    for r in _csv(z, f"fca_cia_aberta_valor_mobiliario_{ano}.csv"):
        t = (r.get("Codigo_Negociacao") or "").strip().upper()
        if not re.fullmatch(r"[A-Z0-9]{4}[3-8]", t) or r.get("Mercado") != "Bolsa" or (r.get("Data_Fim_Negociacao") or "").strip():
            continue
        if not re.search(r"A[çc][õo]es", r.get("Valor_Mobiliario", ""), re.I) or t in vistos:
            continue
        vistos.add(t)
        out.append({"ticker": t, "cnpj": r["CNPJ_Companhia"]})
    return out


def precos_b3(dias=10):
    """Fechamento mais recente de cada código, do arquivo oficial COTAHIST (mesmo leitor da coleta da B3)."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # python -I não põe a pasta do script no path
    import b3_coleta
    hoje = dt.date.today()
    for k in range(dias):
        d = hoje - dt.timedelta(days=k)
        if d.weekday() >= 5:
            continue
        try:
            linhas = b3_coleta.ler(baixar(b3_coleta.URL.format(d.strftime("%d%m%Y"))))
        except Exception:
            continue
        return d.isoformat(), {x["ticker"]: (float(x["fechamento"]), float(x["volume"])) for x in linhas}
    return None, {}


def baixar(url):
    req = urllib.request.Request(url, headers={"User-Agent": "rfn-financas-coleta"})
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read()


def main():
    token = os.environ.get("RFN_MKT_TOKEN", "")
    if not token:
        print("::error::RFN_MKT_TOKEN ausente")
        return 1
    ano = dt.date.today().year
    empresas = {}
    for a in (ano - 2, ano - 1, ano):            # o mais recente de cada empresa vence
        try:
            dados = ler_dfp(baixar(DFP_URL.format(ano=a)), a)
        except Exception as e:                    # ano ainda sem arquivo
            print(f"DFP {a}: sem dados ({e})")
            continue
        print(f"DFP {a}: {len(dados)} empresas")
        for cnpj, d in dados.items():
            if cnpj not in empresas or d["dt_refer"] >= empresas[cnpj]["dt_refer"]:
                empresas[cnpj] = d
    tickers = []
    for a in (ano, ano - 1):
        try:
            tickers = ler_tickers(baixar(FCA_URL.format(ano=a)), a)
            break
        except Exception as e:
            print(f"FCA {a}: sem dados ({e})")
    data_preco, precos = precos_b3()
    preco_cnpj = {}                                  # preço do código mais negociado de cada empresa
    for t in tickers:
        p = precos.get(t["ticker"])
        if p and (t["cnpj"] not in preco_cnpj or p[1] > preco_cnpj[t["cnpj"]][1]):
            preco_cnpj[t["cnpj"]] = p
    fund = []
    for cnpj, d in empresas.items():
        p = preco_cnpj.get(cnpj)
        acoes, ok = conferir_acoes(d["acoes"], d["contas"]["pl_controladora"], p[0] if p else None)
        ind = indicadores(d["contas"], acoes if ok else None)
        fund.append({"cnpj": cnpj, "nome": d["nome"][:80], "dt_refer": d["dt_refer"], "versao": d["versao"],
                     "demonstracao": d["demonstracao"], "acoes": acoes if ok else None, "acoes_informadas": d["acoes"],
                     "acoes_conferidas": ok, **d["contas"], **ind})
    print(f"{len(fund)} empresas, {len(tickers)} códigos de ações; preços de {data_preco}; "
          f"ações conferidas em {sum(1 for f in fund if f['acoes_conferidas'])}")
    corpo = json.dumps({"fonte": "cvm", "tickers": tickers, "fundamentos": fund}).encode()
    req = urllib.request.Request(FN_URL, data=corpo, method="POST",
                                 headers={"Content-Type": "application/json", "x-rfn-device": token})
    with urllib.request.urlopen(req, timeout=180) as r:
        print(json.loads(r.read()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
