# Como colocar o Gerador de PDF online no Railway (uso de 1 dia)

Os nomes dos botões do Railway podem mudar um pouco; a ideia é sempre a mesma.

## Antes de começar
- Escolha uma **senha forte** para o app (ela será a de acesso online).
- O repositório do GitHub precisa continuar **privado**.
- Esta versão online **não usa Telegram nem consulta de CPF**. Os dados pessoais (histórico, CPFs, sessão do Telegram, predefinidos) **não vão para o servidor**: ele começa vazio.

## Passo a passo
1. Entre em **railway.com** e crie a conta com o seu GitHub. No plano Free não pede cartão (confira na tela).
2. Clique em **New Project → Deploy from GitHub repo** e autorize o Railway a ver o repositório `gerador-de-documentos`.
3. O código está na branch **`ccr-d88ee712-skgtte`**. Nas configurações do serviço (**Settings → Source**), escolha essa branch.
4. Na aba **Variables**, crie a variável **`SENHA_INICIAL`** com a senha escolhida. (Para trocar a senha depois, mude o valor e reinicie.)
5. Em **Settings → Networking**, clique em **Generate Domain**. Esse é o endereço que você vai abrir.
6. Espere o **deploy** terminar (a primeira vez demora alguns minutos, porque instala o LibreOffice).
7. Abra o endereço, entre com a senha e **gere um PDF de teste** antes de depender dele.

## Opcional: guardar o histórico entre reinícios
Crie um **Volume** no serviço e monte em **`/app/config`**. Sem ele, o histórico some quando o app reinicia (a senha continua funcionando, pois vem da variável).

## Se o PDF falhar ou o app reiniciar sozinho
Provavelmente falta memória: o plano Free limita a 0,5 GB e o LibreOffice é pesado. Veja a aba **Metrics** e os **Logs**. Saídas: o plano Hobby do Railway (US$ 5, dá para cancelar depois) ou o Fly.io.

## No fim do dia: apagar tudo
1. No Railway: **Project → Settings → Delete Project**.
2. Se quiser, remova o acesso do Railway ao GitHub em **GitHub → Settings → Applications**.
