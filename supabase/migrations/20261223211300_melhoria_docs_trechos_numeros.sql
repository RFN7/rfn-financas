-- Melhoria pós-Fase 5 (23/12/2026): números que a extração do PDF partiu com espaço nos trechos coletados ANTES
-- de scripts/docs_coleta.py ganhar juntar_numeros ("R$ 0, 23172427" -> "R$ 0,23172427", "2 2 de fevereiro" ->
-- "22 de fevereiro", "1. 251" -> "1.251"). Mesmas 4 regras do coletor (conferidas lado a lado com o Python).
-- Só documentos públicos (docs.trechos); tsv é coluna gerada e se atualiza sozinha. Rodar de novo não muda nada.
update docs.trechos set texto = regexp_replace(regexp_replace(regexp_replace(regexp_replace(texto,
  '(R\$ ?\d{1,3}) ?([.,]) (?=\d{2})', '\1\2', 'g'),
  '(?<!\d)(\d{1,3}) ?([.,]) (?=\d{3,})', '\1\2', 'g'),
  '(\d) ([.,])(?=\d)', '\1\2', 'g'),
  '\y([0-3]) ([0-9])(?= de (?:janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\y)', '\1\2', 'gi')
where texto ~ '\d ?[.,] \d|\d [.,]\d|\y[0-3] [0-9] de ';
