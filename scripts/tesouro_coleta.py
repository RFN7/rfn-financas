#!/usr/bin/env python3
"""Fase 4.4: coleta de preços e taxas do Tesouro Direto (roda no GitHub Actions, .github/workflows/tesouro.yml).

Baixa o arquivo público PrecoTaxaTesouroDireto.csv (Tesouro Transparente, ~15 MB), fica só com os
últimos DIAS dias e envia em lotes para a edge function mktingest. Só biblioteca padrão.
Precisa de RFN_MKT_TOKEN (token de dispositivo com escopo mktingest:*), que vem dos Secrets do GitHub.
"""
import csv, datetime as dt, io, json, os, sys, urllib.request

CSV_URL = ("https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/"
           "resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/PrecoTaxaTesouroDireto.csv")
FN_URL = "https://lckyrmhlrvuprkbqapez.supabase.co/functions/v1/mktingest"
CABECALHO = ["Tipo Titulo", "Data Vencimento", "Data Base", "Taxa Compra Manha", "Taxa Venda Manha",
             "PU Compra Manha", "PU Venda Manha", "PU Base Manha"]
LOTE = 4000


def num(s: str) -> str:
    s = (s or "").strip()
    return s.replace(".", "").replace(",", ".") if s else ""


def iso(s: str) -> str:
    return dt.datetime.strptime(s.strip(), "%d/%m/%Y").date().isoformat()


def main() -> int:
    token = os.environ.get("RFN_MKT_TOKEN", "")
    dias = int(os.environ.get("DIAS") or "10")
    if not token:
        print("::error::RFN_MKT_TOKEN ausente")
        return 1
    req = urllib.request.Request(CSV_URL, headers={"User-Agent": "rfn-financas-coleta"})
    with urllib.request.urlopen(req, timeout=180) as r:
        bruto = r.read()
    linhas = list(csv.reader(io.StringIO(bruto.decode("latin-1")), delimiter=";"))
    if [c.strip() for c in linhas[0]] != CABECALHO:
        print(f"::error::cabeçalho do arquivo mudou: {linhas[0]}")
        return 1
    corte = (dt.date.today() - dt.timedelta(days=dias)).isoformat()
    sel = []
    for r in linhas[1:]:
        if len(r) < 8 or not r[0].strip():
            continue
        d = iso(r[2])
        if d < corte:
            continue
        sel.append({"tipo": r[0].strip(), "vencimento": iso(r[1]), "data": d,
                    "taxa_compra": num(r[3]), "taxa_venda": num(r[4]),
                    "pu_compra": num(r[5]), "pu_venda": num(r[6]), "pu_base": num(r[7])})
    datas = sorted({x["data"] for x in sel})
    print(f"arquivo: {len(bruto)/1e6:.1f} MB, {len(linhas)-1} linhas; enviando {len(sel)} desde {corte} "
          f"(datas {datas[0] if datas else '-'} a {datas[-1] if datas else '-'})")
    gravadas = 0
    for i in range(0, len(sel), LOTE):
        corpo = json.dumps({"fonte": "tesouro", "linhas": sel[i:i + LOTE]}).encode()
        req = urllib.request.Request(FN_URL, data=corpo, method="POST",
                                     headers={"Content-Type": "application/json", "x-rfn-device": token})
        with urllib.request.urlopen(req, timeout=120) as r:
            resp = json.loads(r.read())
        gravadas += int(resp.get("gravadas", 0))
        print(f"lote {i // LOTE + 1}: {resp}")
    print(f"ok: {gravadas} linhas novas ou alteradas")
    return 0


if __name__ == "__main__":
    sys.exit(main())
