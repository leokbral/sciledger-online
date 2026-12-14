# Migração dos endereços do SciLedger

Verificado em 19/11/2026: `sciledger.imd.ufrn.br` e `devsciledger.imd.ufrn.br` já resolvem para `177.20.150.253` e recebem o certificado institucional válido `*.imd.ufrn.br`. Os dois, porém, chegam à instância de produção porque os nomes novos ainda não constam nos blocos `server_name` do Nginx ativo.

**Estado atual:** DNS e certificado estão prontos. Os dois `.env` já têm `SITE_URL`, `ORIGIN` e `ORCID_REDIRECT_URI` dos nomes novos; `MONGO_URL` e `MONGODB_URI` apontam para `milhouse` na produção e `fargodb` no dev. As alterações dos `.env` ainda não foram aplicadas aos processos. A próxima ação é instalar as configurações Nginx preparadas na seção 3 com `sudo`; só depois fazer o build e reiniciar os processos na seção 4. O cadastro das URLs novas no portal ORCID ainda precisa ser confirmado.

| Ambiente | Endereço antigo             | Endereço novo              | Porta interna | Banco em `MONGO_URL` |
| -------- | --------------------------- | -------------------------- | ------------- | -------------------- |
| Produção | `scideep.imd.ufrn.br`       | `sciledger.imd.ufrn.br`    | 3000          | `milhouse`           |
| Dev      | `dev.sciledger.imd.ufrn.br` | `devsciledger.imd.ufrn.br` | 3002          | `fargodb`            |

## Onde cada mudança é feita

| Local                  | Arquivo ou sistema                                                                  | Alteração                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| DNS da UFRN            | STI                                                                                 | Já concluído: os dois nomes novos apontam para `177.20.150.253`. Nenhum novo certificado precisa ser solicitado.         |
| ORCID                  | Configuração dos clientes de produção e dev no portal ORCID                         | Acrescentar as duas URLs de retorno descritas abaixo.                                                                    |
| Nginx em `mongovm`     | `/etc/nginx/sites-available/sciledger` e `/etc/nginx/sites-available/sciledger-dev` | Instalar as configurações preparadas; requer `sudo`.                                                                     |
| Aplicação em `mongovm` | `/var/www/sciledger/.env` e `/var/www/sciledger-dev/.env`                           | Atualizar `SITE_URL`, `ORIGIN`, `ORCID_REDIRECT_URI` e alinhar `MONGODB_URI` ao `MONGO_URL` do mesmo arquivo.            |
| Código-fonte           | Este repositório                                                                    | As referências aos novos nomes foram preparadas localmente. Publicá-las nos dois diretórios da aplicação antes do build. |
| Processos              | PM2 em `mongovm`                                                                    | Reconstruir e reiniciar `sciledger` e `sciledger-dev` depois de atualizar código e `.env`.                               |

## 1. Cadastrar as URLs no ORCID

No cliente ORCID usado pela produção, cadastrar `https://sciledger.imd.ufrn.br/orcid/callback`. No cliente usado pelo dev, cadastrar `https://devsciledger.imd.ufrn.br/orcid/callback`. Manter as URLs antigas durante a transição, se o portal permitir. Esta etapa é feita no portal ORCID, não em um arquivo do servidor.

## 2. Preparar os `.env` no servidor

Conectar com `ssh mongovm`. Antes de editar, criar cópias privadas:

```sh
cp -p /var/www/sciledger/.env /var/www/sciledger/.env.before-hostname-cutover
cp -p /var/www/sciledger-dev/.env /var/www/sciledger-dev/.env.before-hostname-cutover
chmod 600 /var/www/sciledger/.env.before-hostname-cutover /var/www/sciledger-dev/.env.before-hostname-cutover
```

Editar **`/var/www/sciledger/.env`**, de produção:

```dotenv
SITE_URL=https://sciledger.imd.ufrn.br
ORIGIN=https://sciledger.imd.ufrn.br
ORCID_REDIRECT_URI=https://sciledger.imd.ufrn.br/orcid/callback
```

Editar **`/var/www/sciledger-dev/.env`**, de desenvolvimento:

```dotenv
SITE_URL=https://devsciledger.imd.ufrn.br
ORIGIN=https://devsciledger.imd.ufrn.br
ORCID_REDIRECT_URI=https://devsciledger.imd.ufrn.br/orcid/callback
```

Em cada arquivo, manter o `MONGO_URL` existente: produção aponta para `milhouse` e dev para `fargodb`. O aplicativo usa `MONGO_URL`. O `MONGODB_URI` já foi alinhado ao **valor completo** do `MONGO_URL` do mesmo ambiente, sem publicar esse valor ou as credenciais. Alguns scripts usam `MONGODB_URI` antes de `MONGO_URL`.

Não há `DTH_CONVERT_URL` definido nesses dois `.env` no momento. Se essa variável for adicionada, usar a URL do respectivo ambiente ou o serviço local `http://127.0.0.1:8000/api/convert`.

Editar os arquivos não altera os processos já em execução; o passo 4 aplica os novos valores.

## 3. Trocar o roteamento no Nginx

Os arquivos preparados no repositório são [`deploy/nginx/sciledger.conf`](../deploy/nginx/sciledger.conf) e [`deploy/nginx/sciledger-dev.conf`](../deploy/nginx/sciledger-dev.conf). Cópias iguais estão em `/home/sciledger/hostname-cutover/` no servidor.

- `/etc/nginx/sites-available/sciledger` passará a atender `sciledger.imd.ufrn.br` com proxy para `localhost:3000`. O endereço antigo `scideep.imd.ufrn.br` redirecionará para o novo.
- `/etc/nginx/sites-available/sciledger-dev` passará a atender `devsciledger.imd.ufrn.br` com proxy para `localhost:3002`. A porta 80 do endereço antigo redirecionará para o novo. O HTTPS do endereço antigo continua inválido porque seu certificado expirou.
- Ambos os blocos HTTPS usarão `/etc/nginx/certs/imd-2026/__.imd.ufrn.br.chained+root.crt` e `/etc/nginx/certs/server.key`, já usados pela produção.

Um administrador deve revisar os arquivos preparados e executar em `mongovm`:

```sh
sudo cp -a /etc/nginx/sites-available/sciledger /etc/nginx/sites-available/sciledger.before-hostname-cutover
sudo cp -a /etc/nginx/sites-available/sciledger-dev /etc/nginx/sites-available/sciledger-dev.before-hostname-cutover
sudo install -m 644 /home/sciledger/hostname-cutover/sciledger.conf /etc/nginx/sites-available/sciledger
sudo install -m 644 /home/sciledger/hostname-cutover/sciledger-dev.conf /etc/nginx/sites-available/sciledger-dev
sudo nginx -t && sudo systemctl reload nginx
```

Se `nginx -t` falhar, **não recarregar** o Nginx. Restaurar os dois arquivos `.before-hostname-cutover`, testar novamente e então recarregar.

## 4. Publicar código, reconstruir e reiniciar

Publicar primeiro as mudanças locais do código nos dois diretórios do servidor. Entre os arquivos alterados estão `src/hooks.server.ts`, `src/lib/server/orcid/redirectUri.ts`, `src/routes/(app)/api/dth/convert/+server.ts` e `vite.config.ts`. As mudanças locais ainda não estão publicadas. O script `sciledger_deploy.sh` faz `git reset --hard origin/main`; não executá-lo antes de registrar e enviar as alterações locais que devem ser preservadas.

Depois que código e `.env` estiverem corretos, executar como usuário `sciledger` em `mongovm`:

```sh
cd /var/www/sciledger
npm run build
NODE_OPTIONS="-r dotenv/config" BODY_SIZE_LIMIT=20971520 PORT=3000 HOST=0.0.0.0 pm2 restart sciledger --update-env

cd /var/www/sciledger-dev
npm run build
NODE_OPTIONS="-r dotenv/config" BODY_SIZE_LIMIT=20971520 PORT=3002 HOST=0.0.0.0 pm2 restart sciledger-dev --update-env

pm2 save
```

O build é necessário porque algumas rotas importam variáveis de `$env/static/private`.

## 5. Conferir o resultado

```sh
dig +short sciledger.imd.ufrn.br A
dig +short devsciledger.imd.ufrn.br A
curl -sS -o /dev/null -w '%{http_code}\n' https://sciledger.imd.ufrn.br/
curl -sS -o /dev/null -w '%{http_code}\n' https://devsciledger.imd.ufrn.br/
```

Os dois DNS devem retornar `177.20.150.253`, e os dois comandos `curl` devem funcionar **sem `-k`**. Conferir em seguida login por senha, sessão após atualizar a página, login ORCID, links de e-mail e conversão DTH em cada ambiente. Verificar no Nginx que o nome de produção vai para a porta 3000 e o nome dev para a 3002; não inferir o banco só pela aparência das páginas.
