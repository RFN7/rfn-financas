# ADR 0003: avisos de vencimento por e-mail, enviados pelo Apps Script

- **Status:** aceita (13/12/2026, decisão do dono)

## Contexto
O dono quer ser avisado antes de vencer uma conta fixa ou parcela. O Supabase no plano grátis não envia e-mail personalizado sem um SMTP próprio. Já existe um Google Apps Script na conta do dono, rodando com gatilho de tempo, para ler os e-mails do BTG.

## Decisão
- Uma rodada por dia, num **gatilho novo do mesmo Apps Script** (ex.: 8h).
- O script chama a Edge Function `avisos` com um **token de dispositivo próprio**, escopo `avisos:*`, só leitura do que vence e registro do que foi avisado.
- A função devolve a lista do que vence dentro do prazo configurado, sem o que já foi avisado, e grava em `fin.avisos_enviados`.
- O script envia **um e-mail resumo** para o próprio dono com `MailApp` (Gmail dele, sem serviço novo).
- A função nunca paga nada nem marca conta como paga.

## Consequências
- Sem custo e sem serviço novo; a cota do Gmail (100 e-mails/dia em contas comuns) sobra.
- Se o Apps Script parar, os avisos param junto com o BTG: o RUNBOOK ganha a checagem dos dois.
- Notificação no iPhone fica como evolução possível, sem mudar a função.
