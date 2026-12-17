"""Testes da coleta de documentos públicos (Fase 5.4), sem rede e com dados sintéticos."""
import os, sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "scripts"))
import docs_coleta as dc  # noqa: E402


def test_cortar_respeita_tamanho_pagina_e_contexto():
    frase = "A companhia aprovou o pagamento de dividendos de R$ 1,25 por ação. "
    pag1 = frase * 40
    pag2 = "Segunda página com o calendário de pagamento em 15 de janeiro. " * 3
    trechos = dc.cortar([pag1, pag2], tam=300)
    assert trechos, "deveria gerar trechos"
    assert all(len(t) <= 300 for _, t in trechos)
    assert {p for p, _ in trechos} == {1, 2}
    # o trecho seguinte repete a última frase do anterior (contexto)
    assert trechos[1][1].startswith(frase.strip())


def test_cortar_frase_gigante_e_minimo():
    tabela = "x" * 2500
    trechos = dc.cortar(["curto", tabela], tam=1000, minimo=60)
    assert [p for p, _ in trechos] == [2, 2, 2]
    assert all(len(t) <= 1000 for _, t in trechos)
    assert dc.cortar(["   ", "ok."]) == []


def test_limpar_junta_hifen_e_espacos():
    assert dc.limpar("distri-\nbuição   de lucros\n\n  final") == "distribuição de lucros\nfinal"


XML = b"""<?xml version="1.0" encoding="UTF-8"?>
<DadosEconomicoFinanceiros>
  <DadosGerais><NomeFundo>FUNDO TESTE FII</NomeFundo><ResponsavelInformacao>Fulano de Tal</ResponsavelInformacao></DadosGerais>
  <InformeRendimentos>
    <Provento><CodNegociacao>TEST11</CodNegociacao>
      <Rendimento><DataBase>2026-11-30</DataBase><ValorProvento>1.10</ValorProvento>
        <DataPagamento>2026-12-14</DataPagamento><PeriodoReferencia>Novembro</PeriodoReferencia>
        <RendimentoIsentoIR>Sim</RendimentoIsentoIR></Rendimento></Provento>
    <Provento><CodNegociacao>TEST13 </CodNegociacao>
      <Rendimento><ValorProvento>1.10</ValorProvento></Rendimento></Provento>
  </InformeRendimentos>
</DadosEconomicoFinanceiros>"""


def test_fnet_rendimentos_so_do_ticker_e_sem_nome_de_pessoa():
    linhas = dc.fnet_rendimentos(XML, "TEST11")
    assert linhas == ["Rendimento de TEST11 (FUNDO TESTE FII): R$ 1,10 por cota, data-base 30/11/2026, "
                      "pagamento 14/12/2026, referente a Novembro, isento de IR."]
    assert "Fulano" not in " ".join(linhas)


def _ipe(**k):
    base = {"CNPJ_Companhia": "11.111.111/0001-11", "Nome_Companhia": "EMPRESA TESTE S.A.", "Categoria": "Fato Relevante",
            "Tipo": "", "Especie": "", "Assunto": "Dividendos", "Data_Entrega": "2026-12-01", "Protocolo_Entrega": "000001IPE01",
            "Versao": "1", "Link_Download": "https://www.rad.cvm.gov.br/ENET/frmDownloadDocumento.aspx?x=1"}
    base.update(k)
    return base


def test_filtrar_ipe_categoria_janela_empresa_e_versao():
    linhas = [
        _ipe(),
        _ipe(Versao="2", Data_Entrega="2026-12-02"),                       # versão nova do mesmo protocolo
        _ipe(Protocolo_Entrega="000002IPE", Categoria="Assembleia"),       # categoria fora
        _ipe(Protocolo_Entrega="000003IPE", Data_Entrega="2026-01-01"),    # fora da janela
        _ipe(Protocolo_Entrega="000004IPE", CNPJ_Companhia="22.222.222/0001-22"),  # empresa não acompanhada
        _ipe(Protocolo_Entrega="000005IPE", Link_Download="http://outro.site/x"),  # link fora da CVM
    ]
    docs = dc.filtrar_ipe(linhas, {"11.111.111/0001-11": "TEST3"}, "2026-06-01")
    assert len(docs) == 1
    d = docs[0]
    assert (d["chave"], d["versao"], d["ticker"], d["titulo"]) == ("000001IPE01", 2, "TEST3", "Fato Relevante: Dividendos")


def test_cnpj_fii_pelo_isin():
    geral = [{"Codigo_ISIN": "BRABCDCTF001", "CNPJ_Fundo_Classe": "99.999.999/0001-99"},
             {"Codigo_ISIN": "BRTESTCTF004", "CNPJ_Fundo_Classe": "12.345.678/0001-90"}]
    assert dc.cnpj_fii(geral, "TEST11") == "12345678000190"
    assert dc.cnpj_fii(geral, "NADA11") is None


def test_copom_meta():
    m = dc.copom_meta({"Titulo": "283ª Reunião - 8-9 dezembro, 2026", "Url": "/content/copom/atascopom/ata.pdf",
                       "DataReferencia": "2026-12-09T03:00:00Z"})
    assert m["chave"] == "copom-283" and m["data_doc"] == "2026-12-09"
    assert m["url"] == "https://www.bcb.gov.br/content/copom/atascopom/ata.pdf"
    assert dc.copom_meta({"Titulo": "sem número", "Url": "/x"}) is None


def test_hash_estavel():
    assert dc.hash_texto(["a", "b"]) == dc.hash_texto(["a", "b"])
    assert len(dc.hash_texto(["a"])) == 64


def test_juntar_numeros_quebrados_pelo_pdf():
    assert dc.juntar_numeros("sendo R$ 0, 23172427 em JCP") == "sendo R$ 0,23172427 em JCP"
    assert dc.juntar_numeros("pago em 2 2 de fevereiro de 2027") == "pago em 22 de fevereiro de 2027"
    assert dc.juntar_numeros("total de 1 . 234,56 mil") == "total de 1.234,56 mil"
    # listas e números separados de verdade continuam separados
    assert dc.juntar_numeros("itens 1, 2 e 3; ano 2026, mês 12") == "itens 1, 2 e 3; ano 2026, mês 12"


def test_juntar_numeros_nao_junta_listas():
    assert dc.juntar_numeros("em 2025, 2026 e 2027") == "em 2025, 2026 e 2027"
    assert dc.juntar_numeros("lotes 10, 20 e 30") == "lotes 10, 20 e 30"
    assert dc.juntar_numeros("total de R$ 15, 30 bilhões") == "total de R$ 15,30 bilhões"
