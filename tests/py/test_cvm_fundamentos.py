"""Testes do cálculo de fundamentos com números reais da DFP 2025 publicada na CVM (valores em R$ mil).

WEG S.A. (modelo de empresa comum) e Banco do Brasil (modelo de instituição financeira).
Os esperados foram conferidos à mão a partir das mesmas contas.
"""
import io, os, sys, zipfile
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "scripts"))
import cvm_fundamentos as cf  # noqa: E402


def L(cod, desc, valor, escala="MIL"):
    return {"CD_CONTA": cod, "DS_CONTA": desc, "VL_CONTA": str(valor), "ESCALA_MOEDA": escala}


WEG = {
    "DRE": [L("3.01", "Receita de Venda de Bens e/ou Serviços", 40804110), L("3.05", "Resultado Antes do Resultado Financeiro e dos Tributos", 7998741),
            L("3.11", "Lucro/Prejuízo Consolidado do Período", 6775958), L("3.11.01", "Atribuído a Sócios da Empresa Controladora", 6376219),
            L("3.11.02", "Atribuído a Sócios Não Controladores", 399739)],
    "BPA": [L("1", "Ativo Total", 42645030), L("1.01.01", "Caixa e Equivalentes de Caixa", 6296498), L("1.01.02", "Aplicações Financeiras", 983367)],
    "BPP": [L("2.01.04", "Empréstimos e Financiamentos", 3549314), L("2.02.01", "Empréstimos e Financiamentos", 1041508),
            L("2.03", "Patrimônio Líquido Consolidado", 18553364), L("2.03.06", "Ajustes de Avaliação Patrimonial", 267222),
            L("2.03.09", "Participação dos Acionistas Não Controladores", 1136179)],
    "DVA": [L("7.04.01", "Depreciação, Amortização e Exaustão", -1001296)],
}
WEG_ACOES = 4197317998 - 1622025

BB = {
    "DRE": [L("3.01", "Receitas de Intermediação Financeira", 319462104), L("3.05", "Resultado antes dos Tributos sobre o Lucro", 5613636),
            L("3.11", "Lucro ou Prejuízo Líquido Consolidado do Período", 16781938),
            L("3.11.01", "Atribuído aos Sócios da Empresa Controladora", 13698124), L("3.11.02", "Atribuído aos Sócios não Controladores", 3083814)],
    "BPA": [L("1", "Ativo Total", 2455143253), L("1.01.01", "Caixa", 19737849), L("1.01.02", "Aplicações de Liquidez", 39897676)],
    "BPP": [L("2.03", "Provisões", 38689885), L("2.07", "Patrimônio Líquido Consolidado", 193567416),
            L("2.07.01", "Patrimônio Líquido Atribuído ao Controlador", 189207675),
            L("2.07.02", "Patrimônio Líquido Atribuído aos Não Controladores", 4359741)],
    "DVA": [],
}
BB_ACOES = 5730834040 - 22370399


def test_weg_contas():
    f = cf.extrair(WEG)
    assert f["receita"] == 40804110 * 1000
    assert f["lucro"] == 6775958 * 1000
    assert f["lucro_controladora"] == 6376219 * 1000
    assert f["pl_controladora"] == (18553364 - 1136179) * 1000
    assert f["divida_bruta"] == (3549314 + 1041508) * 1000
    assert f["caixa"] == (6296498 + 983367) * 1000
    assert f["da"] == 1001296 * 1000


def test_weg_indicadores():
    i = cf.indicadores(cf.extrair(WEG), WEG_ACOES)
    assert i["lpa"] == pytest.approx(6376219000 / 4195695973)          # R$ 1,5197 por ação
    assert i["lpa"] == pytest.approx(1.5197, abs=1e-4)
    assert i["vpa"] == pytest.approx(17417185000 / 4195695973)
    assert i["roe"] == pytest.approx(6376219 / 17417185)              # 36,61%
    assert i["roe"] == pytest.approx(0.3661, abs=1e-4)
    assert i["margem_liquida"] == pytest.approx(6775958 / 40804110)   # 16,61%
    assert i["ebitda"] == (7998741 + 1001296) * 1000
    assert i["divida_liquida"] == (4590822 - 7279865) * 1000          # caixa líquido
    assert i["dl_ebitda"] == pytest.approx(-2689043 / 9000037)        # −0,30


def test_banco_usa_outro_modelo_sem_inventar():
    f = cf.extrair(BB)
    assert f["receita"] is None and f["ebit"] is None                  # 3.01/3.05 de banco não são receita/EBIT
    assert f["divida_bruta"] is None and f["caixa"] is None            # "Caixa" sem "Equivalentes" não é lido
    assert f["lucro_controladora"] == 13698124 * 1000
    assert f["pl_controladora"] == 189207675 * 1000                    # 2.07.01, não 2.03 (Provisões)
    i = cf.indicadores(f, BB_ACOES)
    assert i["roe"] == pytest.approx(13698124 / 189207675)            # 7,24%
    assert i["margem_liquida"] is None and i["dl_ebitda"] is None


def test_prejuizo_e_pl_negativo():
    f = {"lucro": -10.0, "lucro_controladora": -10.0, "pl_controladora": -50.0, "receita": 100.0,
         "ebit": -5.0, "da": 1.0, "divida_bruta": 10.0, "caixa": 1.0}
    i = cf.indicadores(f, 10)
    assert i["lpa"] == -1.0
    assert i["roe"] is None                                            # PL negativo: ROE sem sentido
    assert i["dl_ebitda"] is None                                      # EBITDA negativo


def test_escala_unidade_e_sem_acoes():
    f = cf.extrair({"DRE": [L("3.11", "Lucro/Prejuízo do Período", 500, "UNIDADE")], "BPP": [], "BPA": [], "DVA": []})
    assert f["lucro"] == 500 and f["lucro_controladora"] == 500
    assert cf.indicadores(f, None)["lpa"] is None


def _zip(arquivos):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for nome, texto in arquivos.items():
            z.writestr(nome, texto.encode("latin-1"))
    return b.getvalue()


def test_ler_dfp_pega_ultima_versao_e_ultimo_exercicio():
    cab = "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM;GRUPO_DFP;MOEDA;ESCALA_MOEDA;ORDEM_EXERC;DT_INI_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA;ST_CONTA_FIXA\n"
    lin = lambda v, ordem, val: f"84.429.695/0001-11;2025-12-31;{v};WEG S.A.;005410;DRE;REAL;MIL;{ordem};2025-01-01;2025-12-31;3.11;Lucro/Prejuízo Consolidado do Período;{val};S\n"
    dre = cab + lin(1, "PENÚLTIMO", 1) + lin(1, "ÚLTIMO", 100) + lin(2, "ÚLTIMO", 200)
    cap = ("CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;QT_ACAO_ORDIN_CAP_INTEGR;QT_ACAO_PREF_CAP_INTEGR;QT_ACAO_TOTAL_CAP_INTEGR;QT_ACAO_ORDIN_TESOURO;QT_ACAO_PREF_TESOURO;QT_ACAO_TOTAL_TESOURO\n"
           "84.429.695/0001-11;2025-12-31;2;WEG S.A.;1000;0;1000;10;0;10\n")
    out = cf.ler_dfp(_zip({"dfp_cia_aberta_DRE_con_2025.csv": dre, "dfp_cia_aberta_composicao_capital_2025.csv": cap}), 2025)
    e = out["84.429.695/0001-11"]
    assert e["versao"] == 2 and e["contas"]["lucro"] == 200000 and e["acoes"] == 990 and e["demonstracao"] == "consolidado"


def test_ler_tickers_so_acoes_ativas_na_bolsa():
    cab = "CNPJ_Companhia;Data_Referencia;Versao;ID_Documento;Nome_Empresarial;Valor_Mobiliario;Sigla_Classe_Acao_Preferencial;Classe_Acao_Preferencial;Codigo_Negociacao;Composicao_BDR_Unit;Mercado;Sigla_Entidade_Administradora;Entidade_Administradora;Data_Inicio_Negociacao;Data_Fim_Negociacao;Segmento;Data_Inicio_Listagem;Data_Fim_Listagem\n"
    r = lambda vm, t, merc, fim="": f"1;2026-01-01;1;1;X;{vm};;;{t};;{merc};B3;B3;2000-01-01;{fim};NM;2000-01-01;\n"
    txt = cab + r("Ações Ordinárias", "WEGE3", "Bolsa") + r("Units", "TAEE11", "Bolsa") + r("Debêntures", "WEGE11", "Bolsa") \
        + r("Ações Preferenciais", "XPTO4", "Bolsa", "2020-01-01") + r("Ações Ordinárias", "ABCD3", "Balcão Organizado")
    assert [t["ticker"] for t in cf.ler_tickers(_zip({"fca_cia_aberta_valor_mobiliario_2026.csv": txt}), 2026)] == ["WEGE3"]


def test_acoes_em_milhares_sao_corrigidas_pelo_preco():
    # Vale (DFP 2025, versão 2): 4.539.007 − 270.228 "ações" (na verdade milhares); PL controladora R$ 184.299.000 mil;
    # fechamento de 11/12/2026 na B3: R$ 57,99.
    acoes, ok = cf.conferir_acoes(4539007 - 270228, (188926000 - 4627000) * 1000, 57.99)
    assert ok and acoes == (4539007 - 270228) * 1000
    assert 57.99 / (184299000000 / acoes) == pytest.approx(1.343, abs=1e-3)   # P/VP plausível


def test_acoes_em_unidades_ficam_como_estao():
    acoes, ok = cf.conferir_acoes(WEG_ACOES, 17417185000, 47.48)              # WEGE3 em 11/12/2026
    assert ok and acoes == WEG_ACOES


def test_sem_preco_ou_pl_negativo_nao_confere():
    assert cf.conferir_acoes(WEG_ACOES, 17417185000, None) == (WEG_ACOES, False)
    assert cf.conferir_acoes(WEG_ACOES, -5.0, 47.48) == (WEG_ACOES, False)
    assert cf.conferir_acoes(10, 17417185000, 47.48) == (10, False)            # nenhuma hipótese fecha
