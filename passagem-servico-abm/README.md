# Portal ABM — aplicação local

Aplicação demonstrativa em Next.js para desenvolvimento local do Portal
ABM. Use somente dados fictícios; autenticação, permissões e persistência
não representam um ambiente institucional.

## Cadastro compartilhado de militares (desenvolvimento local)

A tela `/administracao/militares` permite cadastrar, consultar, editar e
inativar militares no PostgreSQL local, além de registrar ou cancelar
férias e outras indisponibilidades. O cadastro usa UUIDs estáveis e mantém
histórico de habilitações. A área é restrita por login e permissões do
Portal, mas continua somente para desenvolvimento e não deve receber
dados reais. O cadastro de militares e as contas de acesso são entidades
distintas.
Os seletores de QIS, Passagem, Escalas e Avisos consultam esse cadastro.
A Passagem já permite salvar e reabrir rascunhos no PostgreSQL local; QIS,
designações manuais de Escalas e Avisos ainda usam armazenamento local. A
Passagem pode ser finalizada somente como registro local de desenvolvimento;
isso não é uma finalização institucional.

Escolha Praça ou Oficial para ver os postos e graduações correspondentes.
As habilitações são selecionadas sem datas no formulário: passam a valer
na data do cadastro ou alteração no fuso `America/Belem`, nunca antes do
ingresso.

Com Docker Desktop instalado e iniciado, no PowerShell, dentro desta pasta:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
docker compose up -d
npm.cmd run auth:secret
npm.cmd run db:migrate
npm.cmd run auth:create-admin -- --email administrador.local@exemplo.invalid --name "Administrador local"
npm.cmd run dev
```

Se `.env` ou `.env.local` já existir, não o sobrescreva: confira e ajuste
manualmente os valores locais necessários. `auth:secret` gera uma chave
aleatória e só a acrescenta quando ainda não existe; não mostra a chave nem
substitui variáveis definidas. O comando de criação inicial pede a senha em
prompt oculto e recusa continuar se já houver contas. Nunca acrescente a
senha à linha de comando.

Depois da criação, abra `http://localhost:3000/login` e entre com a conta
local. A navegação identificará a conta conectada; **Militares** e **Contas
de acesso** aparecem somente para quem tem as permissões correspondentes.
Use somente dados fictícios. Para parar o banco sem apagar o volume local,
execute `docker compose down`.

### Autenticação local (Etapa 14)

Better Auth usa o PostgreSQL local, hash de senha `scrypt`, sessões no banco
com validade de oito horas, cookies `HttpOnly`/`SameSite=Lax`, verificação
de origem nas operações e limite de cinco tentativas de login por dez
minutos. O cadastro público está desativado. A primeira conta precisa ser
criada explicitamente no terminal, após a migração, sem incluir senha no
comando:

```powershell
npm.cmd run auth:create-admin -- --email administrador.local@exemplo.invalid --name "Administrador local"
```

O nome e e-mail do exemplo são fictícios. A CLI solicitará uma senha sem
exibi-la. Depois, use a tela **Contas de acesso** para criar outras contas,
atribuir perfil, associar opcionalmente um UUID do cadastro central fictício
e ativar/inativar usuários. Inativar revoga as sessões existentes.

Os perfis de desenvolvimento são `Administrador do Portal`, `Gestor de
Escalas` e `Consulta`. Permissões são verificadas no servidor, não só na
interface; nenhuma delas permite publicação oficial. A associação de conta
mostra apenas militares fictícios ativos. A identidade, a autorização e a
hospedagem institucionais permanecem pendentes: as rotas de autenticação e
administração retornam indisponíveis fora do desenvolvimento local.

### Preparar candidatos fictícios para testar a geração

O script `scripts/seed-scale-generation-test.mjs` prepara 16 registros
fictícios no cadastro central, usando o endpoint administrativo e suas
validações. Ele não altera registros existentes; o prefixo reservado é
`FICTÍCIO ETAPA11C-`. O script sugere um período de dez dias a partir da
data atual em `America/Belem`, para que as habilitações recém-criadas
cubram o teste. Não há indisponibilidades criadas para esses registros.

Primeiro execute a prévia somente de leitura:

```powershell
node --env-file=.env.local scripts/seed-scale-generation-test.mjs
```

Para inserir, confirme que o PostgreSQL local contém somente dados
fictícios e execute explicitamente:

```powershell
node --env-file=.env.local scripts/seed-scale-generation-test.mjs --apply --allow-existing-records
```

O script pedirá a frase `CRIAR ETAPA11C` antes de inserir. O argumento
`--allow-existing-records` só reconhece que outros registros locais
podem existir; eles nunca são atualizados ou apagados. Sem essa
confirmação ou sem o servidor local disponível, nenhuma inserção ocorre.
Execuções posteriores verificam o prefixo e não duplicam os registros.
Após o cadastro, abra `/escalas`, selecione o período mostrado pelo
script e confirme o histórico vazio para gerar a simulação. Todos os
militares fictícios ativos, habilitados e disponíveis para os dez dias
concorrem automaticamente; qualquer férias ou indisponibilidade que cruze
o período exclui o militar dessa simulação. Os resultados não são
publicados; após a geração, use **Salvar rascunho** para persistir o
resultado fictício no PostgreSQL local e recuperá-lo após reiniciar o Next.js.

Em `/escalas`, o laboratório **Simular três dezenas consecutivas** é um
experimento independente do cadastro: usa somente uma turma fictícia
embutida no motor, incluindo férias e ingresso no cenário de alterações.
Cada dezena só alimenta a seguinte depois de uma escala válida e de um
encerramento simulado. Expectativa, crédito e execução são contabilizados
separadamente; repetir o encerramento não duplica o histórico. Use
**Salvar simulação** para persistir o relatório completo como rascunho
experimental; isso não publica a escala, não atualiza K/B oficial nem
representa execução real. A tela interrompe a sequência se a PoC não
certificar as quatro fases. No laboratório, o mestre CLARABEL usa tolerância
interna `1e-8`; a validação independente e a exigência de certificação
permanecem ativas. Esse ajuste não muda a configuração padrão das outras
gerações.

O calendário e a tabela exibem somente resultados aceitos pela validação
consolidada. Resultados bloqueados mantêm diagnósticos, sem designações
nem contagens utilizáveis. Na escala manual, Auxiliar e Condutor devem
ter UUIDs diferentes; registros antigos sem vínculo continuam legíveis.

O acompanhamento tenta novamente após falhas de comunicação. Depois de
três falhas consecutivas, oferece **Retomar acompanhamento**, conservando
o identificador da tarefa e impedindo iniciar outra enquanto a tarefa
existente não for resolvida. Se o servidor informar que a tarefa expirou
ou não existe, os controles são liberados para uma nova geração.

O Compose publica o PostgreSQL somente em `127.0.0.1:54329`, e o
repositório só aceita o banco `portal_abm_dev` em loopback. Os comandos
`npm.cmd run test:domain`, `npm.cmd run lint` e `npm.cmd run build`
verificam testes de domínio, lint e build. Com o PostgreSQL local ativo,
`npm.cmd run test:integration` executa testes de autenticação/contas,
cadastro e rascunhos de escala em schemas isolados com dados fictícios,
removidos ao final. A migração aditiva
`0004_experimental_scale_drafts.sql` cria tabelas separadas para resultados
experimentais e suas designações; ela não escreve no histórico oficial.
A migração `0005_duty_roster_administration.sql` acrescenta estados
administrativos locais, versões de controle, contexto de geração e eventos
append-only. A área de rascunhos permite encaminhar para revisão, marcar
aguardando aprovação e arquivar; as transições usam versão esperada e chave
idempotente. As transições novas registram a conta autenticada e um snapshot de sua
identificação; eventos anteriores continuam como `development_local`, sem
atribuição retroativa. Esses estados nunca aprovam nem publicam escalas. O
snapshot matemático e as designações originais são protegidos contra
alteração ou exclusão no banco.

A migração `0006_portal_authentication.sql` cria as tabelas Better Auth,
limitação de tentativas, associação opcional a `personnel` e a referência
dos novos eventos de escala a uma conta. A migração é aditiva e preserva os
eventos locais antigos. O serviço de autenticação, os endpoints de contas e
o registro de identidade das transições estão cobertos por testes em schema
PostgreSQL isolado.
Em 13/11/2026, lint, TypeScript, build, 35 testes de domínio e 4 testes de
integração passaram. O `auth check schema` passou contra o PostgreSQL local.
No navegador, um schema temporário fictício validou login, revisão de um
rascunho, auditoria autenticada, administração/associação de conta e
recuperação após reiniciar o Next.js; o schema foi removido ao final. O
banco público local continua sem contas, para que o usuário crie seu
primeiro administrador pelo procedimento interativo acima. Esse parágrafo
registra apenas a validação da Etapa 14 naquela data; veja a seção de
verificações atuais no fim deste README.

### Decisão experimental de escalas (Etapa 15)

A migração `0007_experimental_roster_decisions.sql` acrescenta decisões
append-only, sem mudar os estados administrativos existentes. Depois de um
rascunho chegar a `awaiting_approval`, a conta autorizada pode registrar
aprovação ou rejeição **na simulação**, com justificativa, identidade
autenticada, chave idempotente e versões do rascunho/resultado. A validação
histórica da Etapa 15 usou `portal_admin`, `scale_manager` e `viewer`; esses
perfis foram substituídos na Fase 2 pelos perfis técnicos `administrator` e
`user`, com edição limitada à autoria.

Antes de aprovar, o servidor reavalia integridade do snapshot, origem e
vínculo dos participantes, conflitos de período/descanso e alterações no
cadastro desde a geração. A justificativa não substitui essas verificações.
Uma rejeição pode ser registrada mesmo quando há bloqueadores, para manter
o registro experimental auditável. O resultado matemático e o estado
administrativo permanecem separados: aprovar na simulação não converte
`FEASIBLE` em `OPTIMAL`, não publica a escala, não cria obrigações e não
altera K/B ou o histórico oficial. Resultados sintéticos e histórico vazio
continuam identificados como experimentais.

Os testes de integração cobrem aprovação e rejeição, bloqueios de prontidão,
permissão negada, autoria, imutabilidade do resultado, idempotência e
concorrência. A validação visual foi concluída em uma cópia temporária do
app, em `http://127.0.0.1:3001`, com `PGOPTIONS` apontando para um schema
fictício isolado. O administrador aprovou um rascunho `FEASIBLE`; após
reiniciar a instância, o estado, a decisão e os eventos foram recuperados.
Um segundo rascunho com conflitos teve a aprovação bloqueada e foi rejeitado
na simulação. A conta `viewer` não viu os botões e recebeu HTTP 403 ao tentar
a mesma API. Esse resultado registra a matriz histórica da Etapa 15, anterior
à consolidação dos perfis na Fase 2. O teste confirmou cookies
`HttpOnly`/`SameSite=Lax` sem
atributo `Domain`: a instância usou `127.0.0.1`, separado do host
`localhost` da aplicação existente.

O schema e a cópia temporária foram removidos ao final; o servidor existente
na porta 3000 permaneceu em execução. O schema público continuou com 17
militares, 3 rascunhos, 100 designações, 3 eventos antigos sem ator e
nenhuma conta, sessão ou decisão experimental.

### Rascunhos persistentes da Passagem (Etapa 16)

A migração aditiva `0008_service_passage_drafts.sql` foi aplicada ao
PostgreSQL local. Ela cria uma tabela de rascunhos versionados com o estado
parcial do formulário em JSONB e uma tabela de referências UUID com chave
estrangeira para o cadastro central de militares. A estrutura inicial de
passagens completas da migração 0001 não foi enfraquecida nem sobrescrita.

Em `/nova-passagem`, **Salvar rascunho** persiste os dados gerais, snapshots
dos participantes, viaturas, abastecimentos, ocorrências, providências e
campos ainda incompletos. A lista permite reabrir e continuar o rascunho.
A criação usa chave idempotente e as atualizações exigem a versão esperada;
conflitos retornam HTTP 409 sem apagar o estado local. As APIs verificam a
sessão e a autorização no servidor. A política provisória de desenvolvimento
permite a cada conta consultar e editar somente seus rascunhos; o
Administrador do Portal pode consultar todos, mas não editar rascunhos
alheios.

Os dados antigos de demonstração/localStorage não são convertidos. Arquivos
de comprovantes não são enviados nem persistidos. Antes da finalização, os
dados continuam como rascunhos locais; a finalização de desenvolvimento cria
um registro relacional local, sem publicação, histórico institucional ou
efeitos em outros módulos.

O fluxo foi validado no navegador em uma cópia temporária do Portal, em
`http://127.0.0.1:3001`, ligada por `PGOPTIONS` a um schema fictício isolado.
Uma conta administradora fictícia salvou as cinco etapas, recarregou a
página, reabriu o rascunho, editou uma viatura e gravou a versão 2. O banco
confirmou autoria, responsável pela atualização, um abastecimento, uma
ocorrência e quatro referências UUID ao cadastro central; logout também foi
verificado. Testes de integração em schema isolado cobrem HTTP 401/403,
propriedade, repetição idempotente, criações/atualizações concorrentes,
conflito de versão e recuperação após reabrir a conexão PostgreSQL.

Após a migração, o schema público local continuou com 17 militares, 3
rascunhos de Escalas, 100 designações e 3 eventos `development_local`;
permaneceu sem passagens, rascunhos de Passagem, contas ou sessões. O schema
do teste de navegador foi removido. Lint, TypeScript, 37 testes de domínio,
o teste de integração direcionado e build com Webpack em cópia isolada
passaram naquela validação da Etapa 16; os resultados mais recentes estão
na seção Verificações abaixo.

### Histórico de rascunhos da Passagem

A rota `/historico`, disponível na navegação de Passagem, consulta os
rascunhos que a conta pode ler pela API protegida já existente. A busca
ignora diferenças de acentuação e procura por data, responsável, UUID e
versão (`2`, `v2` ou `versão 2`). Os termos de uma busca por texto precisam
coincidir no mesmo campo; o filtro de datas considera o início do serviço.
A tela informa que lista até 100 rascunhos recentes.

**Reabrir rascunho** navega para `/nova-passagem?draftId=<UUID>`. O
formulário carrega os dados pela API de detalhe existente, mantém os campos
editáveis e permite salvar uma nova versão. Atualmente, ambos os perfis
consultam todos os rascunhos; `user` edita somente os próprios, enquanto
`administrator` pode editar qualquer rascunho ainda aberto. Isso não cria
histórico oficial de serviços finalizados nem altera o modelo do banco.

### Finalização local da Passagem (Etapa 18)

O proprietário pode finalizar o próprio rascunho depois que o servidor
revalida os campos e a conferência exige confirmação explícita; o perfil
`administrator` também pode finalizar rascunhos editáveis de outras contas. A
finalização grava, em uma transação, o cabeçalho em `service_passages`, as
viaturas, abastecimentos, ocorrências, providências e referências UUID com
snapshots em tabelas relacionadas. O rascunho JSONB é mantido, ligado ao
registro completo e marcado `finalized`; repetição da requisição não cria
duplicatas. O servidor rejeita a edição comum após a finalização, e a tela
continua somente para leitura após recarregar.
A validação exige nomes preenchidos para Auxiliar e Condutor e limita
litros a três casas decimais e valor/saldo a duas, bloqueando a finalização
sem arredondar valores silenciosamente.
O `/historico` lista até 100 registros finalizados locais em seção separada.
Ambos os perfis podem consultá-los; registros finalizados permanecem somente
para leitura para todos. Isso não cria histórico oficial.

Essa operação é estritamente de desenvolvimento local, com dados fictícios.
Não publica nem finaliza oficialmente um serviço, não atualiza K/B e não
representa autoridade institucional. Fotos de comprovantes não são gravadas.
Correções administrativas com justificativa e trilha de auditoria ainda não
estão implementadas. A migração aditiva
`0009_service_passage_finalization.sql` foi aplicada ao PostgreSQL local de
desenvolvimento; os registros e contas usados no teste de navegador ficaram
somente em schema temporário.

Na validação histórica da Etapa 18, uma conta fictícia do antigo perfil
`viewer` finalizou o próprio rascunho. Esse nome técnico foi substituído na
Fase 2. Após recarregar, o registro completo e o estado somente para leitura
foram recuperados; a API rejeitou a edição comum com HTTP 409. Repetir a
finalização retornou o mesmo registro. Os testes também confirmaram que
itens parcialmente
preenchidos bloqueiam a operação, e que os snapshots/UUIDs foram persistidos.
O schema temporário foi removido e as contagens do schema público não mudaram.

Consulte [`docs/ETAPA_10_CADASTRO_CENTRAL.md`](../docs/ETAPA_10_CADASTRO_CENTRAL.md)
para o escopo dos dados globais, dados específicos de Escalas e limites
daquela etapa. Para o estado consolidado e os próximos passos, consulte
[`docs/ESTADO_ATUAL_E_CONTINUIDADE.md`](../docs/ESTADO_ATUAL_E_CONTINUIDADE.md).

## Verificações

Execute os comandos na pasta `passagem-servico-abm`:

```powershell
npm.cmd run lint
npm.cmd exec -- tsc --noEmit
npm.cmd run test:domain
npm.cmd run build
```

Com o PostgreSQL local saudável, rode também `npm.cmd run test:integration`.
Os testes criam schemas temporários com dados fictícios e os removem ao
final. Não execute as migrações em banco remoto; elas aceitam apenas o
PostgreSQL local `portal_abm_dev`.

O Next.js e `eslint-config-next` estão em `16.5.1`. Para reproduzir a
instalação validada, use `npm.cmd ci`; a auditoria registrada após essa
instalação encontrou zero vulnerabilidades. Não use `npm audit fix --force`.

Validação anterior (10/12/2026): lint, TypeScript, 38 testes de domínio,
4 testes de integração PostgreSQL, build e auditoria completa passaram.
O motor, a PoC e o adaptador Python também passaram suas suítes em Python
3.14.10 (50, 67 e 27 testes, respectivamente); um teste do adaptador
registrou aviso numérico do CVXPY. Use somente dados fictícios.

Validação autenticada da Etapa 17B (10/12/2026): lint, TypeScript, 43
testes de domínio, 4 testes de integração PostgreSQL e build passaram.
No navegador, `/historico` sem sessão redirecionou com HTTP 307 para
`/login`, e a API de lista respondeu HTTP 401. Em schema temporário com
três contas fictícias, o usuário A consultou 100 de seus 102 rascunhos,
o usuário B consultou seus 2, e o administrador consultou os 100 mais
recentes de 105 registros totais. A tela avisou sobre o limite. O rascunho
mais antigo de A não apareceu na busca/lista, mas o detalhe direto do
registro próprio respondeu HTTP 200.

Busca por data, responsável, UUID, versão numérica e `vN`, intervalo de
datas, combinação de filtros, entradas vazias/inexistentes, caracteres
especiais e intervalo invertido foram verificados. A e B receberam HTTP 403
ao consultar rascunhos alheios, inclusive por URL/API direta. O administrador
leu rascunhos de ambas as contas, mas sua tentativa de edição de um rascunho
alheio foi rejeitada com HTTP 403 e a versão permaneceu inalterada.

Cada usuário reabriu seu rascunho, conferiu os dados gerais, referências
UUID, viaturas, abastecimentos, ocorrências e providências, alterou uma
observação, salvou e recarregou a página. O rascunho de A passou da versão 2
para 3 e o de B da versão 1 para 2; os campos e snapshots continuaram
persistidos. Uma falha de pesquisa por versão (dígitos confundidos com a
data) e falsos positivos em buscas por responsável foram corrigidos; os
testes cobrem `v2`/`versão 2` e termos no mesmo campo.

Os dados de teste — 105 rascunhos, três contas e três militares fictícios —
existiram somente no schema temporário, que foi removido. Suas contagens
públicas permaneceram iguais (17 militares; zero contas, passagens e
rascunhos da Passagem; 3 rascunhos de Escalas, 100 designações e 3 eventos).
Depois, com autorização, a migração 0009 foi aplicada ao PostgreSQL local
`portal_abm_dev`; ela alterou o schema, mas não inseriu registros. O limite
atual de 100 rascunhos permanece.

Validação histórica da Etapa 18 (10/12/2026): lint, TypeScript, 53 testes de
domínio, 4 testes de integração PostgreSQL e build passaram. No navegador,
uma conta fictícia do antigo perfil `viewer` finalizou o próprio rascunho.
Após recarregar, o registro
completo e o estado somente para leitura foram recuperados; a API rejeitou a
edição comum com HTTP 409, e repetir a finalização retornou o mesmo registro.
Os testes também confirmaram o bloqueio de itens parcialmente preenchidos,
autorização do proprietário, snapshots/UUIDs e ausência de comprovantes
persistidos. Correções administrativas auditadas continuam pendentes.

### Fase 2 — integridade e permissões

Os perfis técnicos atuais são `administrator` e `user`. A migração
`0010_phase2_integrity_permissions.sql` mapeia os valores históricos,
acrescenta propriedade às gerações salvas sem atribuir autoria aos registros
antigos e cria auditoria de contas. Ambos os perfis consultam os registros;
Usuário edita/finaliza apenas rascunhos próprios e Administrador pode editar/
finalizar qualquer rascunho aberto. Passagens finalizadas são somente
leitura para todos. Contas, vínculos e cadastro de militares só são
alterados por Administrador.

Os snapshots de militares da Passagem são resolvidos no servidor por UUID,
na criação e na atualização. A auditoria registra a conta autenticada e o
perfil; ações de bootstrap usam ator explícito de sistema. Criação de conta
compensa uma falha da transação do Portal e as atualizações de vínculo,
perfil e estado ativo/inativo são transacionais.

QIS, Avisos e designações manuais de Escalas continuam no `localStorage`,
sem conversão dos dados. Como não há autoria local confiável, Usuário
consulta e somente Administrador pode alterar esses registros pela
interface. Isso não é autorização de servidor nem publicação oficial.

A migração 0010 foi validada em PostgreSQL descartável, mas não foi aplicada
ao banco local `portal_abm_dev`; antes de aplicar, é necessário revisar o
bloqueio de vínculos conta–militar duplicados. Lint, typecheck com `.next`
regenerado, 54 testes de domínio, 4 testes de integração em PostgreSQL
descartável e build passaram. Nenhum arquivo Python foi alterado; não houve
commit, push, merge, PR, migração local ou início da Fase 3.
