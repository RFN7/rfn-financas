#!/usr/bin/env python3
"""Fase 4.5: cotações da B3 (roda no GitHub Actions, .github/workflows/b3.yml).

Baixa os arquivos oficiais diários COTAHIST_Dddmmaaaa.ZIP da B3 dos últimos DIAS dias (dia sem pregão = 404,
é pulado), fica com o mercado à vista em lote padrão (ações BDI 02, FIIs 12, ETFs 14) e envia para a edge
function mktingest (fonte "b3"). Só biblioteca padrão. Precisa de RFN_MKT_TOKEN (Secrets do GitHub).
Layout: https://www.b3.com.br (SeriesHistoricas_Layout.pdf).
"""
import datetime as dt, io, json, os, sys, urllib.error, urllib.request, zipfile

URL = "https://bvmf.bmfbovespa.com.br/InstDados/SerHist/COTAHIST_D{}.ZIP"
FN_URL = "https://lckyrmhlrvuprkbqapez.supabase.co/functions/v1/mktingest"
BDIS = {"02", "12", "14"}
LOTE = 4000


def ler(conteudo_zip: bytes):
    z = zipfile.ZipFile(io.BytesIO(conteudo_zip))
    linhas = z.read(z.namelist()[0]).decode("latin-1").splitlines()
    if not linhas or not linhas[0].startswith("00COTAHIST"):
        raise ValueError("arquivo sem o cabeçalho COTAHIST")
    out = []
    for l in linhas:
        if not l.startswith("01") or len(l) < 188:
            continue
        bdi, mercado, ticker = l[10:12], l[24:27], l[12:24].strip()
        if mercado != "010" or bdi not in BDIS:
            continue
        p = lambda a, b: f"{int(l[a:b]) / 100:.2f}"
        d = l[2:10]
        out.append({"ticker": ticker, "data": f"{d[:4]}-{d[4:6]}-{d[6:]}", "nome": l[27:39].strip(), "bdi": bdi,
                    "abertura": p(56, 69), "maxima": p(69, 82), "minima": p(82, 95), "fechamento": p(108, 121),
                    "negocios": str(int(l[147:152])), "volume": p(170, 188)})
    return out


def enviar(token: str, linhas: list) -> int:
    gravadas = 0
    for i in range(0, len(linhas), LOTE):
        corpo = json.dumps({"fonte": "b3", "linhas": linhas[i:i + LOTE]}).encode()
        req = urllib.request.Request(FN_URL, data=corpo, method="POST",
                                     headers={"Content-Type": "application/json", "x-rfn-device": token})
        with urllib.request.urlopen(req, timeout=120) as r:
            gravadas += int(json.loads(r.read()).get("gravadas", 0))
    return gravadas


def main() -> int:
    token = os.environ.get("RFN_MKT_TOKEN", "")
    dias = int(os.environ.get("DIAS") or "7")
    if not token:
        print("::error::RFN_MKT_TOKEN ausente")
        return 1
    hoje = dt.date.today()
    achados = 0
    for k in range(dias, -1, -1):
        d = hoje - dt.timedelta(days=k)
        if d.weekday() >= 5:
            continue
        try:
            req = urllib.request.Request(URL.format(d.strftime("%d%m%Y")), headers={"User-Agent": "rfn-financas-coleta"})
            with urllib.request.urlopen(req, timeout=90) as r:
                conteudo = r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                print(f"{d}: sem arquivo (sem pregão ou ainda não publicado)")
                continue
            raise
        linhas = ler(conteudo)
        achados += 1
        print(f"{d}: {len(linhas)} ativos, {enviar(token, linhas)} gravados")
    if achados == 0:
        print("::warning::nenhum arquivo da B3 no período")
    return 0


if __name__ == "__main__":
    sys.exit(main())
