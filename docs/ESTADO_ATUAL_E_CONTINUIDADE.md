# Portal ABM — estado atual e continuidade

Este documento é o ponto de partida para continuar o projeto em outro
computador ou em uma nova conversa com o Copilot. Ele complementa, mas
não substitui, os requisitos detalhados em
`docs/ESPECIFICACAO_FUNCIONAL.md`, o plano em
`docs/PLANO_DE_IMPLEMENTACAO.md` e as regras permanentes em
`.github/copilot-instructions.md`.

## 1. Objetivo do projeto

Construir, por etapas pequenas, um portal interno demonstrativo para a
Academia Bombeiro Militar (ABM), começando pela Passagem de Serviço e
reunindo também QIS, Escalas de Serviço e Avisos e Determinações.

Documentos anteriores citam os protótipos HTML v0.8 (visual) e v0.6
(funcional da Passagem), mas os arquivos não estão presentes neste
checkout. Um fluxo descrito nesses documentos não deve ser tratado como
implementado sem conferência do código atual.

## 2. Estado real da aplicação Next.js

A aplicação fica em `passagem-servico-abm/` e usa Next.js App Router,
React, TypeScript e Tailwind CSS.

| Área | Existe hoje | Limite importante |
|---|---|---|
| Início e navegação | Página inicial e shell compartilhado responsivo | Não são indicadores operacionais oficiais |
| Passagem de Serviço | Formulário de cinco etapas; ambos os perfis consultam tudo; Usuário edita/finaliza rascunhos próprios e Administrador pode editar/finalizar qualquer rascunho aberto | Finalizados são somente leitura para todos; sem finalização institucional, correções administrativas auditadas, comprovantes privados ou histórico oficial |
| QIS (`/qis`) | Editor semanal e rascunhos locais; responsável selecionado no cadastro central | Login compartilhado é local; sem PDF assinado integrado ou publicação oficial |
| Escalas (`/escalas`) | Calendário e designações manuais locais; gerador experimental assíncrono; rascunhos e simulações fictícias persistidos no PostgreSQL local | Revisão exige sessão e permissão; resultados continuam rascunhos, sem publicação, K/B oficial ou histórico de execuções |
| Avisos (`/avisos`) | Mural local; responsável pela publicação selecionado no cadastro central | Login local; anexos não são enviados nem persistidos; publicação não é oficial |
| Cadastro compartilhado (`/administracao/militares`) | Administração de militares, habilitações e indisponibilidades com PostgreSQL local | Acesso restrito no servidor a contas com permissão; somente desenvolvimento local |
| Histórico e relatórios | `/historico` pesquisa até 100 rascunhos e 100 finalizados locais autorizados; finalizados abrem somente para consulta | Busca limitada aos 100 mais recentes de cada tipo; histórico oficial e relatórios ainda não implementados |

`localStorage` é usado em demonstrações de QIS, designações manuais de
Escalas e Avisos. Não é banco compartilhado entre usuários ou dispositivos.
A Passagem permite salvar explicitamente rascunhos no PostgreSQL local, mas
isso não equivale a finalização ou registro institucional. O Portal tem
login local e permissões no servidor para operações priorizadas; o perfil
demonstrativo do QIS ainda não representa autorização institucional.

**Veredito de maturidade (10/12/2026):** protótipo funcional para
desenvolvimento local, com persistência parcial de rascunhos; não é MVP
institucional. Estimativa orientativa: **~40% do escopo funcional total**
e **<10% de prontidão para produção**. A estimativa considera a cobertura
dos módulos e requisitos, não linhas de código ou esforço: infraestrutura
local/cadastro/autenticação estão parcialmente prontos; Passagem tem rascunhos,
consulta e finalização persistente somente local, mas não finalização/histórico
institucional; Escalas é experimental; QIS e Avisos são locais; relatórios,
comprovantes privados e controles institucionais faltam.

Na Etapa 18, o proprietário pode finalizar o próprio rascunho após
revalidação no servidor e confirmação explícita; o Administrador também pode
finalizar qualquer rascunho ainda aberto. A operação cria em transação
o registro completo em `service_passages` e tabelas relacionadas, mantém o
snapshot JSONB, salva referências UUID/snapshots e bloqueia edição comum,
inclusive após recarregar. Isso continua sendo somente desenvolvimento local,
sem publicação, alteração de K/B ou autoridade institucional. A migração
aditiva `0009_service_passage_finalization.sql` foi aplicada ao PostgreSQL
local `portal_abm_dev`; testes de integração e navegador usaram schemas
temporários. A aplicação da migração não criou registros no schema público.
A conferência exige nomes não vazios para Auxiliar e Condutor e rejeita,
antes da gravação, precisão superior a três casas em litros e duas em valor
ou saldo, sem arredondamento silencioso.
O Histórico também lista passagens finalizadas localmente em seção separada.
Ambos os perfis podem consultá-las; todos veem esses registros somente para
leitura. Isso não cria histórico oficial.

Antes de mexer numa tela, confirme no código o comportamento atual. Não
infira que uma rota, componente ou requisito descrito aqui já existe.

### Correções verificadas em 13/11/2026

- A resposta destinada ao Portal remove designações de resultados
  bloqueados; a normalização TypeScript e a interface também verificam
  o status consolidado antes de alimentar o calendário e a tabela.
- Escalas manuais recusam o mesmo UUID para Auxiliar e Condutor, tanto
  no formulário quanto no repositório local. Nomes iguais não são usados
  para inferir identidade; a leitura de snapshots antigos foi preservada.
- Falhas temporárias de acompanhamento são repetidas automaticamente.
  Após três falhas consecutivas, a tela oferece retomada da mesma tarefa;
  uma tarefa inexistente/expirada libera a geração de outra.
- Foram aprovados 144 testes Python e 34 testes de domínio TypeScript,
  além de lint, verificação de tipos e build de produção. Permanece um aviso de precisão
  numérica CVXPY no teste de integração. Nenhum dado do banco foi alterado
  por essas verificações.

## 3. Regras e decisões de negócio já aprovadas

- Existem somente dois perfis de acesso previstos: `Usuário da ABM` e
  `Administrador`. Oficial, Auxiliar, Condutor e responsáveis são
  participantes registrados, não perfis de login.
- Campos que identificam militares devem selecionar pessoas do cadastro
  mestre, com filtro de função quando necessário e preservação de
  snapshots históricos. Texto livre para oficial externo é permitido
  apenas no campo Oficial de Dia da Passagem.
- Viaturas fixas: `APS-112` (Ford Ka, gasolina) e `AR-99` (L200 Triton,
  Diesel S10). Distância válida é hodômetro final menos inicial; uma
  viatura operacional exige hodômetros e nível de tanque; uma baixada
  exige justificativa.
- Abastecimentos podem ser zero ou muitos. Aceitar vírgula ou ponto
  decimal e normalizar valores; limitar litros a três casas e valor/saldo
  a duas, rejeitando precisão excedente. Proteger comprovantes em
  armazenamento privado quando houver integração real.
- A Passagem exige ocorrência ou `Sem alteração`, nunca os dois juntos.
  O texto especial exato é `O serviço transcorreu sem alterações`.
- Após finalização real, edição comum deve ser bloqueada. Correções
  administrativas exigirão justificativa e auditoria persistente.
- Qualquer usuário pode publicar Aviso ou Determinação, conforme regra
  aprovada; isso ainda não significa autorização real implementada.
- A seção MOP permanece provisória e independente. Não inventar sua
  finalidade nem associá-la às viaturas sem confirmação.
- Usar dados exclusivamente fictícios até autorização institucional.

As regras completas e restantes estão na especificação funcional e nas
instruções do Copilot.

## 4. Etapa 9: regras administrativas e histórico contínuo de escalas

O motor independente em `escala-engine/` usa Python + OR-Tools CP-SAT,
schemas JSON v2 e a sequência lexicográfica de cinco fases
J1 → J2 → J3 → J4 → P8. O modo padrão `certified` conserva a política
estrita. O modo opcional `operational_provisional` tenta melhorar fases
posteriores sob limites que impedem piora dos valores já certificados ou
dos melhores candidatos anteriores; seus resultados permanecem
provisórios e são relatados separadamente. A explicação completa e a
medição da Etapa 8 estão em
`docs/ETAPA_8_HISTORICO_ESCALAS.md` e `escala-engine/README.md`.

No fixture fictício congelado da Etapa 7 (SHA-256
`38c0b3ac67c4576023a42e5af1f7f029874c7fb2cfdedec9e19d9fc980956af3`),
J1 ficou `OPTIMAL` e J2 `FEASIBLE` com ambos os modos. A continuação
operacional melhorou modestamente J3, J4 e P8 sem alterar J1/J2,
habilitações ou descanso. Nenhuma escala foi persistida nem integrada
ao Portal.

A suíte da PoC, do motor e da integração passou com **123 testes** em
Python 3.14.10; houve um aviso numérico CVXPY em um teste da PoC. Use
`escala-engine\\.venv314\\Scripts\\python.exe` neste ambiente; a faixa do
projeto continua Python >=3.10 e <3.15. Se o ambiente virtual não existir
em outro computador, siga as instruções de `escala-engine/README.md`.

As regras de crédito/execução agora estão consolidadas para serviço
normal, venda, permuta, substituição por atestado, descanso de quatro
dias, férias e ingresso. A proposta de reservas de K/E na publicação,
consolidação idempotente no encerramento, modelo relacional, aprovação
provisória, exemplos e plano da Etapa 10 estão em
`docs/ETAPA_9_HISTORICO_CONTINUO.md`. Essa proposta ainda requer decisões
administrativas para cancelamentos, períodos sobrepostos, autoridade de
aprovação e retificações; nenhuma regra nova foi implementada.

O JSON v2 não diferencia execução confirmada de compromisso futuro
publicado. Também rejeita registros de histórico com datas no período
solicitado. Evoluir o contrato antes de persistir e integrar escalas
consecutivas; não chamar compromisso futuro de execução confirmada.

### Histórico da integração e persistência (Etapas 10–12)

Os itens abaixo registram o que ocorreu em cada etapa e podem descrever um
estado anterior. Para o estado válido hoje, use a tabela da seção 2 e as
seções das Etapas 14–16.

- A aplicação Next.js fica em `passagem-servico-abm/`. Início, Passagem,
  QIS, Escalas e Avisos são módulos de desenvolvimento. QIS, designações
  manuais de Escalas e Avisos usam armazenamento local; a Passagem agora
  também persiste rascunhos explicitamente no PostgreSQL local, sem
  finalização oficial.
- A Etapa 10 acrescentou um cadastro compartilhado de militares, APIs
  administrativas, migração PostgreSQL aditiva, Compose local e consulta
  server-side para elegibilidade de Escalas. As migrações foram aplicadas
  no PostgreSQL local e um teste isolado validou o repositório. O fluxo
  completo pelo navegador ainda precisa ser validado com dados fictícios.
- A Etapa 11 integrou os seletores de Passagem, Escalas, Abastecimentos,
  QIS e Avisos a `GET /api/personnel/options`, uma projeção server-side
  local que retorna UUID, nome de guerra, nome completo, posto/graduação,
  categoria, situação ativa e habilitações, sem identificador funcional
  nem justificativas de indisponibilidade. O filtro de categoria usa o
  catálogo de postos/graduações do banco; os filtros de função consultam
  a vigência das habilitações e, em Escalas, a indisponibilidade na data.
- As escolhas novas guardam UUID e snapshots no formato local do módulo.
  Registros antigos permanecem legíveis e não são associados por nome.
  A lista fixa fictícia foi removida. A integração não converte os dados
  locais em persistência PostgreSQL.
- A área administrativa, os seletores e o gerador continuam explicitamente
  restritos ao desenvolvimento, sem autenticação institucional. A instância
  antiga em `127.0.0.1:3000` servia código desatualizado e retornava 500;
  após reiniciar o Next da pasta correta, as consultas HTTP válidas
  responderam 200 e filtros inválidos foram rejeitados com 400.
- A migração de pessoal não cria o histórico contínuo de escalas.
- A Etapa 11B adicionou uma chamada experimental local ao motor Python:
  tarefas em memória com ID, acompanhamento e resultado recuperável enquanto
  o processo Next está ativo. O comando do worker é fixo e recebe somente
  UUIDs e dados mínimos consultados no PostgreSQL; o navegador não envia
  comandos arbitrários. Os resultados não são persistidos e tarefas em
  andamento se perdem se o servidor for reiniciado.
- A simulação exige confirmação explícita de militares fictícios e histórico
  vazio; a API inclui apenas nome de guerra começado por `FICTÍCIO `. K/B
  ficam zerados, designações locais não são importadas, e nenhuma escala é
  publicada nem tratada como serviço executado.
- A Etapa 11C criou `passagem-servico-abm/scripts/seed-scale-generation-test.mjs`,
  acionado explicitamente e protegido para o PostgreSQL local `portal_abm_dev`.
  O script usa as APIs e validações do cadastro central, cria 16 registros
  fictícios com prefixo exclusivo, não altera registros existentes e confirma
  a inclusão antes de escrever. A prévia e uma segunda execução confirmaram
  que os registros existentes são reconhecidos sem duplicação.
- A tela `/administracao/militares` exibiu os 16 registros de teste. Em
  `/escalas`, para 12–21/11/2026, apareceram 16 candidatos elegíveis: 14 para
  Auxiliar e Condutor e 2 somente para Auxiliar. A geração foi iniciada pelo
  botão da interface em modo `operational_provisional`, com confirmação de
  histórico vazio, e retornou 10 dias/20 designações em 45,58 segundos.
  O status foi `FEASIBLE` (`PROVISIONAL_VALID_SCALE`), com última fase L1
  certificada igual a 0; a interface não anunciou `OPTIMAL`. A validação
  independente encontrou 10 vagas por função, nenhum conflito no mesmo dia,
  UUIDs do conjunto selecionado, nenhuma indisponibilidade no período e
  intervalo mínimo de cinco dias entre serviços da mesma pessoa.
- Na Etapa 11C, o resultado permaneceu apenas na tarefa local em memória.
  Na Etapa 12, resultados fictícios passaram a poder ser salvos como
  rascunhos, sem publicação, baseline ou contabilização de execução. Um
  registro preexistente fora do prefixo de teste foi preservado e não foi
  enviado ao motor; não o utilize em simulações.
- A geração agora inclui automaticamente todos os candidatos fictícios
  ativos, habilitados e disponíveis para os dez dias. Qualquer período ativo
  de férias/indisponibilidade que cruze a dezena exclui o militar inteiro da
  lista enviada ao motor. O seletor manual de participantes foi removido; o
  servidor reconsulta o cadastro e envia a lista completa, sem aceitar UUIDs
  escolhidos pelo navegador.
- O laboratório `/escalas` executa três dezenas sequenciais com 16 militares
  fictícios iniciais e, no cenário de alterações, um ingresso posterior,
  férias, venda, permuta e substituição médica. Cada fechamento simulado
  transporta K/execução e B/expectativa separadamente, usa hashes de estado e
  ignora repetição idempotente. Um período bloqueado não altera os saldos.
  O laboratório não consulta o cadastro PostgreSQL nem altera K/B oficial;
  o relatório completo pode ser salvo como rascunho experimental.
- Em 13/11/2026, o cenário com alterações fechou as três dezenas em
  aproximadamente 111 s: as duas primeiras tiveram escala L1 `FEASIBLE`
  (`PROVISIONAL_VALID_SCALE`) e a terceira `OPTIMAL`. A PoC certificou as
  quatro fases L2 nos três períodos; a tela mantém a qualidade de cada
  resultado separada. No laboratório, CLARABEL usa tolerância interna
  `1e-8`, registrada na configuração; verificações independentes e gates de
  certificação continuam ativos. A configuração padrão da PoC permanece
  `1e-9`.

### Etapa 12 — rascunhos experimentais persistidos

- O Docker Compose local usa o serviço `postgres` em
  `127.0.0.1:54329`. O HTTP 503 dos seletores ocorreu porque a conexão com
  o PostgreSQL local não estava disponível; a causa operacional anterior
  (por que a instância estava indisponível) não foi confirmada. Com o
  serviço saudável, os seletores responderam HTTP 200; a consulta retornou
  17 opções sem imprimir nomes, e a API de candidatos para 13/11/2026
  retornou 16 participantes fictícios com UUID.
- A migração aditiva `0004_experimental_scale_drafts.sql` cria tabelas
  específicas para rascunhos e designações. Elas guardam o contrato completo
  retornado pela tarefa, períodos, status do motor/PoC, modo, fase certificada,
  timestamps, versão do contrato e snapshots. A tabela de designações
  referencia UUIDs do cadastro para escalas normais e mantém referências
  sintéticas separadas para o laboratório. A exclusividade por tarefa e o
  `INSERT ... ON CONFLICT` tornam o salvamento idempotente.
- `POST /api/admin/scale-generation/saved` recebe somente o UUID da tarefa,
  recupera seu resultado já validado da memória do servidor e o grava numa
  transação. Não aceita JSON de resultado enviado pelo navegador. `GET` lista
  rascunhos e `GET /api/admin/scale-generation/saved/[id]` recupera relatório
  e designações sem executar novamente o motor. A tarefa original precisa
  ainda existir no processo para o primeiro salvamento; se expirou, a API
  retorna 404 e não inventa resultado.
- A tela `/escalas` apresenta `Salvar rascunho`, `Salvar simulação` e a lista
  de registros salvos, incluindo períodos, quantidade de designações,
  qualidade matemática, status e indicação fictícia. Resultados `FEASIBLE`
  continuam provisórios; os dados de cada dezena são navegáveis e consultáveis.
- As operações continuam restritas ao desenvolvimento local. O estado
  administrativo inicial é `draft`; a Etapa 13 acrescenta transições locais
  para revisão, aguardando aprovação e arquivado. Não há endpoint de publicação,
  alteração de K/B oficial, obrigação de serviço ou registro de execução.
  O experimento de três dezenas continua usando participantes sintéticos sem
  vínculo ao cadastro. O registro identificável preexistente não foi
  exibido, alterado nem usado em simulação.
- Validação concluída em schema aleatório isolado: salvamento e recuperação
  de uma escala, simulação de três dezenas, ordem dos períodos, UUIDs e
  snapshots, `FEASIBLE`, fases certificadas, idempotência e rollback. No
  PostgreSQL local, as quatro migrações estão aplicadas. O navegador salvou
  a simulação fictícia de 13/11/2026 a 12/12/2026 com 60 designações e status
  agregado `MIXED`; as dezenas mantêm os status individuais, inclusive
  `FEASIBLE` provisório e `OPTIMAL` na terceira.
- Também foi gerada e salva pelo Portal uma escala simples para
  13/11/2026–22/11/2026: 20 designações em dez datas, dois papéis distintos
  por data e UUIDs/snapshots presentes. O resultado `FEASIBLE` continua
  provisório e o registro permanece `draft`, fictício e não publicado.
- Após encerrar o processo de desenvolvimento e iniciar o Next.js novamente,
  a listagem e a recuperação dos dois resultados responderam HTTP 200 pelo
  PostgreSQL, sem reexecutar o motor. A escala simples recuperou 20
  designações; a simulação recuperou 60, em ordem de 20 por dezena, e a
  interface permitiu navegar até a segunda dezena. O banco contém 2
  rascunhos e 80 designações; o cadastro continua com 17 registros.
- Lint, TypeScript, build, 34 testes de domínio, 3 testes de integração
  PostgreSQL e `git diff --check` passaram. O caminho de salvamento escreve
  somente nas tabelas experimentais `duty_roster_drafts` e
  `duty_roster_draft_assignments`; não publica nem atualiza K/B ou execuções
  oficiais. A contagem de militares permaneceu em 17.

### Etapa 13 — revisão administrativa preparatória

- A migração aditiva `0005_duty_roster_administration.sql` foi aplicada ao
  PostgreSQL local. Ela acrescenta os estados `draft`, `in_review`,
  `awaiting_approval` e `archived`, versão administrativa para concorrência,
  horário da última transição, versão imutável do resultado, referência a
  uma futura versão anterior, contexto de geração e tabela append-only de
  eventos. Triggers protegem o resultado original, designações e auditoria
  contra edição ou exclusão.
- `PATCH /api/admin/scale-generation/saved/[id]` executa transições válidas
  em transação, com `SELECT FOR UPDATE`, versão esperada e chave idempotente.
  `GET /api/admin/scale-generation/saved/[id]/events` lista auditoria.
  `GET` de detalhe também informa contexto e verificações preparatórias.
  Nenhuma operação altera o status matemático.
- A interface `/escalas` mostra versão, ID estável da geração, qualidade
  original, conflitos de período/descanso entre escalas ligadas ao cadastro,
  vínculo ao cadastro, contexto K/B, integridade do snapshot e alertas de
  atualidade do histórico. Observações são opcionais e marcadas para não
  incluir dados sensíveis. Não há edição manual de designações nem ação de
  aprovação ou publicação.
- Os eventos realizados sem autenticação recebem `actor_kind =
  development_local` e `actor_id = NULL`; portanto não representam operação
  ou aprovação institucional. “Aguardando aprovação” é explicitamente
  distinto de “aprovado”. O endpoint continua indisponível fora do
  desenvolvimento local.
- A validação pelo navegador usou uma nova escala inteiramente fictícia,
  sem alterar os dois rascunhos preexistentes: salvamento, encaminhamento
  para revisão, aguardando aprovação e arquivamento. Após recarregar a
  página, o Portal recuperou o estado arquivado, a qualidade original
  `FEASIBLE`, as 20 designações e os três eventos locais, em ordem.
  Os dois registros anteriores continuaram em `draft`, versão 1, sem eventos.
- No banco local há 3 resultados/100 designações/3 eventos administrativos;
  os 17 registros de militares permaneceram. Os testes de integração em
  schema isolado cobrem transições inválidas, idempotência, concorrência,
  preservação do resultado, snapshots imutáveis, conflito de descanso e
  ausência de identidade autenticada. Nenhuma reserva, publicação ou
  escrita em K/B/execução oficial foi implementada.

### Etapa 14 — autenticação e autorização local

- Better Auth 1.7.23 foi integrado ao PostgreSQL local com o plugin de
  administração e CLI correspondente. As senhas usam `scrypt`; as sessões
  ficam no banco, expiram em oito horas e não usam cache de sessão. Os
  cookies de sessão são `HttpOnly` e `SameSite=Lax`; Better Auth valida
  origem/CSRF. As mutações próprias do Portal também exigem `Origin`
  confiável e `Sec-Fetch-Site: same-origin`.
- A migração aditiva `0006_portal_authentication.sql` foi aplicada sem
  alterar os registros anteriores. Cria usuários/contas/sessões/
  verificações, rate limits e uma tabela que associa conta ao UUID de um
  militar sem duplicar seus dados. Acrescenta FK e snapshot de identidade
  aos eventos futuros de Escalas. Os três eventos existentes continuam
  `development_local`, com ator nulo; nenhum usuário foi atribuído
  retroativamente.
- `/login` e o shell compartilhado mostram a identidade conectada e
  oferecem logout. O proxy protege as páginas e todas as APIs administrativas
  verificam sessão e permissão no servidor. As APIs administrativas nativas
  do plugin Better Auth não ficam expostas diretamente.
- Perfis técnicos atuais de desenvolvimento: `administrator` e `user`.
  A migração 0010 mapeia `portal_admin` para `administrator` e
  `scale_manager`/`viewer` para `user`; os nomes antigos abaixo aparecem
  somente em registros históricos e não são mais aceitos como perfis vigentes.
  Usuários consultam tudo e editam apenas rascunhos próprios; Administradores
  editam qualquer rascunho aberto. Nenhum desses perfis concede autoridade
  institucional ou permissão de publicação.
- `/administracao/contas` permite criar contas, definir perfil, ativar/
  inativar e associar opcionalmente um UUID. A associação nesta fase
  aceita somente militares fictícios ativos. A senha inicial é tratada pelo
  Better Auth; a interface nunca a recupera. Desativar uma conta revoga
  suas sessões, e a última conta administradora ativa não pode ser removida
  nem desativada por engano.
- O cadastro público está desativado. A primeira conta deve ser criada
  explicitamente depois de `npm.cmd run db:migrate`: execute
  `npm.cmd run auth:secret` e depois
  `npm.cmd run auth:create-admin -- --email administrador.local@exemplo.invalid --name "Administrador local"`.
  O segredo é acrescentado a `.env.local` somente quando ausente, sem ser
  exibido ou sobrescrever valor configurado. A CLI solicita senha em
  prompt oculto e recusa o bootstrap se já houver contas.
- A autenticação, login e APIs administrativas funcionam somente em
  `NODE_ENV=development`, com a flag local e banco em loopback. Ainda não
  há identidade institucional, confirmação de e-mail, recuperação de senha
  ou configuração de produção. Não exponha este Portal publicamente.
- A integração validou credenciais válidas/inválidas, cadastro fechado,
  cookies, logout, expiração, usuário inativo, revogação de sessões,
  permissões negadas, associação, rate limit, auditoria autenticada e
  bloqueio CSRF. Lint, TypeScript, build, 35 testes de domínio, 4 testes
  de integração PostgreSQL e `auth check schema` passaram.
- A validação de navegador registrada nesta etapa é histórica: na época,
  antes da migração 0010, uma conta `viewer` não viu as áreas administrativas
  e recebeu HTTP 403 nas APIs de administração. Hoje esse perfil foi
  substituído por `user`; não use o resultado histórico como matriz atual.
- No navegador, em schema temporário separado e só com dados fictícios,
  foram validados login, identidade no shell, criação de conta e associação
  ao cadastro, abertura de rascunho `FEASIBLE`, transição para revisão e
  auditoria identificada. Após reiniciar o Next.js, a sessão, a conta, o
  rascunho e o evento foram recuperados. Logout também foi verificado.
- O schema temporário do navegador foi removido após o teste. No banco
  público local permaneceram 17 militares, 3 rascunhos, 100 designações e
  os 3 eventos antigos `development_local` sem ator. Nenhuma conta foi
  criada no banco público; o primeiro administrador será cadastrado
  explicitamente pelo procedimento local.

### Etapa 15 — decisão experimental de escalas

- A migração aditiva `0007_experimental_roster_decisions.sql` foi aplicada.
  Ela cria uma decisão imutável por rascunho, com resultado da simulação,
  justificativa, ator autenticado, versão do rascunho/resultado, chave
  idempotente e snapshot de prontidão. Não altera registros anteriores.
- Registro histórico da Etapa 15 (antes da Fase 2): o endpoint de decisão
  só aceitava rascunhos em `awaiting_approval` e concedia
  `duty_roster:decide_experimental` apenas a `portal_admin`; `scale_manager`
  podia revisar e `viewer` só consultar. A migração 0010 substituiu esses
  perfis: hoje `user` pode editar/decidir apenas sobre gerações próprias e
  `administrator` pode fazê-lo sobre qualquer geração editável. A decisão
  continua separada do estado administrativo `awaiting_approval`.
- A aprovação experimental é bloqueada se o snapshot estiver inconsistente,
  houver conflito de período/descanso ou se participantes do cadastro central
  tiverem sido alterados desde a geração. Origem dos participantes, vínculo,
  histórico K/B vazio, status matemático provisório e ausência de publicação
  institucional são apresentados em verificações próprias. Rejeição exige
  justificativa e pode ser registrada mesmo com bloqueadores.
- A decisão não edita o resultado, a qualidade matemática, designações,
  K/B, créditos, expectativas, execuções ou histórico oficial. Continua
  proibida a publicação. Decisões sintéticas permanecem experimentais.
- Testes de integração isolados cobrem aprovação, rejeição, bloqueio por
  conflito, permissão negada, autoria, replay idempotente concorrente e
  preservação do `FEASIBLE`/resultado original. `test:integration` passou
  (4 testes); `test:domain` passou (35); lint, TypeScript e build passaram.
- A migração foi aplicada ao PostgreSQL local. Antes/depois: 17 militares,
  3 rascunhos, 100 designações, 3 eventos antigos, 0 contas, 0 sessões e
  0 decisões públicas. Os três eventos `development_local` continuam sem
  identidade.
- A validação visual foi concluída em uma cópia temporária do app em
  `http://127.0.0.1:3001`, usando Webpack, `BETTER_AUTH_URL` específico e
  `PGOPTIONS` apontado ao schema fictício. O servidor original na porta
  3000 (PID 26904) permaneceu em execução.
- No navegador, o `portal_admin` entrou, abriu o rascunho elegível e aprovou
  a simulação com justificativa. A tela manteve o estado administrativo
  `awaiting_approval`, o status matemático `FEASIBLE`, 20 designações e
  `publicationEnabled = false`. Após reiniciar o Next.js isolado, a sessão,
  a decisão e os eventos autenticados foram recuperados do PostgreSQL.
- Um segundo rascunho com o mesmo período/participantes exibiu 1 conflito de
  período e 23 de descanso; a API bloqueou a aprovação com HTTP 409 e o
  Administrador registrou a rejeição experimental. A conta `viewer` entrou
  com identidade própria, não viu ações de decisão e recebeu HTTP 403 ao
  tentar a API diretamente.
- Better Auth usou `http://127.0.0.1:3001` enquanto a aplicação original
  usa `http://localhost:3000`. Os cookies de sessão foram confirmados como
  `HttpOnly`, `SameSite=Lax` e host-only (sem `Domain`), mantendo cookies de
  hosts separados; as sessões ficaram no schema isolado.
- O schema e a cópia temporária do app foram removidos. O banco público
  permaneceu com 17 militares, 3 rascunhos, 100 designações, 3 eventos
  `development_local` sem ator e 0 contas, sessões ou decisões. Não houve
  escrita em K/B, alteração de designações nem publicação.

### Etapa 16 — rascunhos persistentes da Passagem de Serviço

- A migração aditiva `0008_service_passage_drafts.sql` foi aplicada ao
  PostgreSQL local. Ela cria `service_passage_drafts` com JSONB versionado
  para preservar etapas parcialmente preenchidas e
  `service_passage_draft_personnel_refs` com FKs para o cadastro central.
  As tabelas de passagens completas da migração 0001 e seus requisitos não
  foram alterados.
- `/nova-passagem` agora permite salvar um rascunho, visualizar a lista da
  conta, reabrir e continuar. O payload preserva os campos das cinco etapas,
  snapshots de nome/posto/graduação e UUIDs selecionados; anexos continuam
  sem upload e não há conversão automática dos dados antigos de localStorage.
- `/historico` lista até 100 rascunhos recentes permitidos pela API. A busca
  textual considera datas, responsável, UUID e versão sem diferenciar
  acentos; a versão pode ser localizada explicitamente por `v2` ou
  `versão 2`; os filtros de data usam o início do serviço. Reabrir encaminha
  para `/nova-passagem?draftId=<UUID>`, que carrega os dados pela API de
  detalhe existente. A tela identifica explicitamente que se trata de
  rascunhos, não de histórico oficial.
- A criação usa uma chave idempotente associada ao hash do payload. A edição
  exige a versão esperada e grava em transação; concorrência desatualizada
  retorna 409. A política descrita na validação original da Etapa 16 foi
  substituída na Fase 2: ambos os perfis consultam todos os rascunhos,
  `user` edita/finaliza apenas os próprios e `administrator` pode editar/
  finalizar qualquer rascunho aberto. Finalizados são imutáveis para ambos.
- O estado permanece `draft`. Não há finalização oficial, escrita em
  `service_passages`, publicação, anexos privados, relatórios ou efeitos
  sobre outros módulos.
- Testes em schema PostgreSQL isolado cobrem criação, leitura, edição,
  recuperação após fechar/reabrir o pool, preservação do payload, UUIDs,
  HTTP 401/403, idempotência e concorrência de criação/atualização. A
  migração aplicada ao schema público não criou passagens nem contas.
- No navegador, em uma cópia temporária em `http://127.0.0.1:3001` com
  `PGOPTIONS` apontado a outro schema fictício, a conta administradora salvou
  o formulário completo, recarregou a página, reabriu, alterou uma viatura e
  persistiu a versão 2. Foram confirmados autoria, responsável pela última
  gravação, um abastecimento, uma ocorrência e quatro referências UUID. O
  logout funcionou; o schema e a cópia temporária foram removidos. A instância
  existente na porta 3000 não foi interrompida.
- Lint, TypeScript, build Webpack em cópia isolada, 37 testes de domínio e o
  teste de integração direcionado passaram. No banco público local, após a
  migração, permaneceram 17 militares, 3 rascunhos de Escalas, 100
  designações e 3 eventos `development_local`; havia 0 passagens, 0
  rascunhos de Passagem, 0 contas e 0 sessões.

### Decisões ainda pendentes

- Decidir a política proposta de reserva de E/K na publicação e
  consolidação no encerramento, inclusive cancelamentos, faltas e
  substituições de períodos parcialmente executados.
- Definir se períodos sobrepostos serão permitidos, quem aprova
  retificações e publicações provisórias, e se haverá dupla aprovação.
- Definir identidade e autorização institucionais antes de qualquer
  persistência/implantação real; Better Auth atual é somente local.
- Escolher provedor autorizado, retenção, backup e recuperação antes de
  persistência real.
- Definir fontes de verdade para efetivo/habilitações/indisponibilidades
  e requisitos de retenção/acesso de dados pessoais.
- Especificar a evolução versionada do contrato para distinguir
  compromissos publicados de execuções confirmadas.

## 5. Banco de dados: estado e proposta

Há uma migração PostgreSQL inicial em
`passagem-servico-abm/database/migrations/0001_service_passages.sql`.
As migrações `0001` a `0009` foram aplicadas no banco local de
desenvolvimento. A migração `0010_phase2_integrity_permissions.sql` foi
criada e validada somente em banco/schema descartável; não foi aplicada ao
PostgreSQL local. A terceira adiciona o catálogo de postos e graduações por
categoria; a quarta persiste rascunhos experimentais e designações; a quinta
acrescenta revisão administrativa e auditoria; a sexta cria as tabelas
Better Auth e a associação de conta a militar; a sétima registra decisões
experimentais imutáveis sem produzir efeitos oficiais; a oitava persiste
rascunhos parciais da Passagem em tabelas separadas; a nona acrescenta os
vínculos da finalização relacional local; a décima consolida perfis,
propriedade de gerações e auditoria. O formulário de
habilitações não pede vigência. O Compose local usa uma porta loopback e um
banco com nome fixo. Ainda não há autenticação institucional, políticas RLS,
armazenamento de arquivos ou backups configurados.

PostgreSQL local e Better Auth foram autorizados para desenvolvimento;
Supabase é uma opção futura para PostgreSQL, identidade institucional e
armazenamento privado. Nada foi aprovado para uso institucional. Não criar
projeto externo nem rodar migração contra serviço remoto sem decisão
explícita do usuário.

O modelo conceitual documentado inclui:

- perfis ligados a contas autenticadas e cadastro mestre de militares;
- viaturas, passagens, viaturas por passagem e abastecimentos;
- ocorrências/categorias e auditoria de correções;
- QIS com versões imutáveis e referência privada ao PDF assinado;
- designações de escala com snapshots;
- avisos, determinações e metadados de anexos privados.

O que foi implementado na Etapa 10 está descrito em
`docs/ETAPA_10_CADASTRO_CENTRAL.md`, incluindo os campos globais, os dados
específicos de Escalas, a consulta de elegibilidade e os comandos locais.
Os seletores já consultam o cadastro central. A Passagem persiste rascunhos
e passagens finalizadas somente localmente; QIS, Escalas manuais,
Abastecimentos e Avisos ainda não têm persistência compartilhada. Nenhum
desses dados é registro oficial.

Antes de qualquer uso real ainda é preciso decidir provedor, identidade
e perfis, autorização por servidor e RLS, política de retenção,
armazenamento de comprovantes, backups/restauração, PDFs, privacidade e
permissões. A migração existente é somente o começo para Passagem, não
representa o esquema completo do Portal.

## 6. Próximos passos para o Portal ABM completo

1. Manter Docker Desktop e o PostgreSQL local disponíveis; em outro
   computador, seguir os passos de configuração documentados em
   `docs/ETAPA_10_CADASTRO_CENTRAL.md`, sem sobrescrever arquivos existentes.
2. Implementar correções administrativas de passagens finalizadas com
   justificativa e trilha de auditoria persistente (autor, data/hora, campo,
   valor anterior e novo), mantendo o fluxo restrito ao desenvolvimento.
3. Considerar paginação ou filtros no servidor para que o Histórico possa
   localizar rascunhos anteriores aos 100 mais recentes, se esse requisito
   for aprovado.
4. Persistir rascunhos e versões do QIS com regras de acesso explícitas,
   sem misturá-los ao perfil demonstrativo atual.
5. Manter Escalas em desenvolvimento paralelo, sem concentrar todo o avanço
   do Portal no motor. Usar o laboratório de três dezenas somente com a
   turma embutida fictícia; a geração de dez dias continua separada e começa
   com baseline vazio.
6. Definir identidade, autorização e políticas institucionais antes de
   remover o bloqueio de desenvolvimento; a autenticação local da Etapa 14
   não deve ser usada em produção.
7. Resolver o Portão 0 descrito em
   `docs/ETAPA_9_HISTORICO_CONTINUO.md`; só então projetar migrações de
   escalas, designações, ledgers e resultados do motor.
8. Evoluir/testar o contrato do motor para separar compromissos publicados
   de execuções confirmadas e integrar o calendário somente após validar
   autorização, concorrência, auditoria e recuperação.
9. Considerar uso real somente após testes e autorização institucional.

Não é necessário concluir todos os módulos antes de escolher um banco,
mas não se deve fingir que armazenamento local é persistência oficial.
Qualquer implantação real depende de autorização.

## 7. Como o Copilot deve retomar o trabalho

### Estado do Git na última conferência

Em 10/12/2026, a branch era `poc-justica-marginais`, com upstream
`origin/poc-justica-marginais`. Havia muitas alterações locais staged das
etapas anteriores e desta revisão; nenhum commit ou push foi feito. O
staging contém código, migrações, relatórios resumidos e documentação.
Antes de enviar ao GitHub, revisar `git status` e `git diff --cached`;
evitar `git add .` sem inspecionar cada arquivo. Não incluir `.env`,
`.env.local`, credenciais, ambientes virtuais ou dados reais. O remoto
configurado é `origin` no repositório `Renanbarrs/passagem-servico-abm-`.

Ao abrir o repositório no outro computador:

1. Ler `.github/copilot-instructions.md`, o `README.md` da raiz,
   `passagem-servico-abm/README.md` e este documento. Ler
   `escala-engine/README.md` quando a tarefa tocar o motor. Os documentos
   `ETAPA_8`, `ETAPA_9`, `ETAPA_10` e o prompt inicial são históricos; não os
   use como descrição do estado atual.
2. Consultar `git status` antes de editar. Preservar alterações já
   existentes e nunca reverter arquivos sem autorização.
3. A Etapa 8 adicionou modo operacional provisório opcional; não confundir
   as buscas heurísticas com certificação. A suíte mais recente passou
   com 123 testes em Python 3.14.10. Repetir os testes se o ambiente ou o
   código mudou.
4. Usar dados fictícios, comandos PowerShell e explicar cada etapa em
   português brasileiro.
5. Se o comando falhar, pedir/analisar a saída completa antes de sugerir
   instalação, remoção de ambiente ou mudança de política do Windows.
6. Ao concluir, informar arquivos alterados, verificações executadas,
   resultado e próximos passos. Distinguir claramente teste não
   executado de teste aprovado.

Uma instrução curta para iniciar a próxima conversa:

> Leia `.github/copilot-instructions.md`, os READMEs da raiz e da aplicação,
> e este documento. A Passagem já persiste rascunhos locais; Escalas tem
> integração experimental e estados administrativos simulados; QIS e Avisos
> ainda são locais. Não há uso institucional nem produção. Confira `git
> status` e preserve as alterações locais. O PostgreSQL de desenvolvimento
> usa Docker Compose; confirme que está saudável antes dos testes de
> integração. O motor usa Python >=3.10 e <3.15; o workspace atual seleciona
> `escala-engine/.venv314`. Next.js e `eslint-config-next` 16.5.1 estão
> integrados; `npm audit` passou sem vulnerabilidades.

### Revisão de continuidade — 09–10/12/2026

- O branch permanece `poc-justica-marginais`, sem commit ou push. Há muitas
  alterações locais staged das etapas anteriores e atuais; não use `git add .`
  sem revisar o staging completo. Não há arquivos não rastreados. Foram
  removidos oito JSONs de execução gerados (detalhes brutos da PoC/integração,
  relatórios completos `integration-demo` e `integration-variation`, e
  snapshots `continuity-*`), pois não são entradas de runtime/teste e podem
  ser regenerados. Fixtures e relatórios resumidos referenciados foram
  mantidos; `.gitignore` exclui as saídas geradas locais.
- O PostgreSQL do Compose estava desligado inicialmente. O Docker Desktop
  foi iniciado e o container existente foi iniciado sem recriar/apagar o
  volume; `pg_isready` confirmou prontidão em `127.0.0.1:54329`.
  `npm.cmd run test:integration` passou: 4/4. Os schemas temporários foram
  removidos pelos testes. Leitura posterior confirmou 17 militares, 0
  passagens, 0 rascunhos de Passagem, 0 usuários/sessões, 3 rascunhos de
  Escalas, 100 designações e 3 eventos `development_local`; nenhuma linha
  pública foi alterada.
- Passaram: ESLint, TypeScript, 38 testes de domínio do Portal; no ambiente
  Python 3.14.10, 50 testes do motor, 67 da PoC e 27 do adaptador. O
  adaptador passou com um aviso numérico do CVXPY; resultados da PoC seguem
  experimentais e precisam de interpretação cuidadosa.
- O Pylance agora seleciona
  `escala-engine/.venv314/Scripts/python.exe`; as importações antes
  assinaladas como ausentes eram consequência do Python 3.15 global, fora
  da faixa do projeto. `.vscode/settings.json` agora registra esse
  interpretador como padrão deste workspace. Permanecem avisos menores de
  variáveis não utilizadas.
- A revisão dos fluxos também corrigiu três casos: a escala experimental
  agora aceita a união de vigências adjacentes para uma função sem aceitar
  lacunas; a auditoria de atualidade usa o timestamp do snapshot consultado
  antes da geração, não o horário de conclusão do worker; e os controles da
  Passagem ficam inertes durante carregamento/salvamento para não perder
  edições. A página inicial agora distingue demonstrações, experimento de
  Escalas e rascunhos locais da Passagem.
- O build original identificou uma vulnerabilidade no Next.js 16.4.2.
  Next.js e `eslint-config-next` 16.5.1 foram integrados ao checkout
  principal; `experimental.agentUpgrade` está configurado como `"security"`.
  `npm audit fix` sem `--force` atualizou dependências transitivas
  compatíveis. Após `npm ci`, `npm audit` encontrou 0 vulnerabilidades.
  Lint, TypeScript, 38 testes de domínio, 4 testes de integração PostgreSQL,
  build e `npm audit` passaram no checkout principal. O worktree temporário
  do upgrade foi removido após a integração. Nenhuma atualização foi
  commitada ou enviada.
- A GitHub PR #1 continua sendo a PoC de justiça. Não foi criada outra PR.
  Não há workflows em `.github/workflows`; os testes atuais são executados
  manualmente. Os arquivos de dependência atualizados continuam staged junto
  das demais alterações locais; não foi feito commit nem push.

### Etapa 17B — validação autenticada do Histórico (10/12/2026)

- A validação foi feita em `http://127.0.0.1:3001`, com Better Auth e
  `PGOPTIONS` limitados ao schema temporário
  `test_passage_history_9e63a99392fc4bbea561156763a57886`. Foram usadas
  três contas fictícias (`portal_admin` e dois `viewer`, perfis técnicos
  históricos substituídos pela Fase 2), três militares e 105 rascunhos. O
  schema e os dados foram removidos ao final.
- `/historico` sem sessão redirecionou com HTTP 307 para `/login`; a API de
  lista sem sessão respondeu 401. Usuário A viu 100 dos seus 102 rascunhos;
  B viu somente os seus dois. O administrador viu os rascunhos de A, B e
  dele, limitados aos 100 mais recentes de 105. A nota de limite apareceu
  na tela. A pesquisa/lista não localizou o registro mais antigo de A, mas
  seu detalhe direto respondeu 200, confirmando que a limitação é da lista,
  não da propriedade do registro.
- Foram verificados texto por data, responsável, UUID e versão (`2`, `v2`
  e `versão 2`), intervalo da data inicial, filtros combinados, resultado
  vazio, texto inexistente, caracteres especiais e intervalo invertido.
  A busca por versão inicialmente confundia dígitos com datas; a busca por
  responsável podia combinar partes do nome com UUID/e-mail. A correção
  exige termos no mesmo campo, trata números como tokens exatos e oferece
  `vN`/`versão N`. 43 testes de domínio cobrem esses casos.
- A e B reabriram os próprios rascunhos e conferiram dados gerais, UUIDs e
  snapshots de militares, APS-112/AR-99, abastecimentos, ocorrências e
  providências. A alterou uma observação e salvou da versão 2 para 3; B
  salvou da versão 1 para 2. Após recarregar, os dados e versões foram
  recuperados. A leitura cruzada por URL/API retornou 403 para A e B; um
  parâmetro de consulta manipulado não ampliou o resultado de A. O
  administrador leu os rascunhos de ambas as contas, mas a tentativa de
  editar um rascunho alheio retornou 403 e a versão não mudou.
- `npm.cmd run lint`, `npm.cmd exec -- tsc --noEmit`,
  `npm.cmd run test:domain` (43/43), `npm.cmd run test:integration` (4/4)
  e `npm.cmd run build` passaram. O teste de integração cria e remove seus
  próprios schemas. A extensão `btree_gist` já existia no schema público;
  nenhuma migração foi aplicada a ele.
- As contagens públicas antes/depois foram idênticas: 17 militares, 0
  contas, 0 passagens, 0 rascunhos de Passagem, 3 rascunhos de Escalas,
  100 designações, 3 eventos e 0 decisões experimentais. Não foram
  sobrescritos `.env`/`.env.local`; nenhuma alteração local foi descartada.
  O servidor temporário em `127.0.0.1:3001` foi encerrado; as portas 3000
  e 3001 estavam livres após a validação.
- O limite de 100 é uma limitação conhecida: pesquisa e listagem não cobrem
  registros mais antigos; paginação ou filtros no servidor ficam para uma
  etapa futura. Não há histórico oficial, finalização ou publicação.
- Estado Git observado ao final: branch `poc-justica-marginais`, 0 arquivos
  staged, 55 caminhos rastreados com mudanças unstaged (incluindo uma
  exclusão que já existia no início) e 121 caminhos não rastreados. Todas as
  alterações locais foram preservadas; nenhuma foi descartada. Não houve
  `git add`, commit, push, reset, restore, clean ou stash, e `.env`/
  `.env.local` não foram alterados.

### Fase 2 — integridade e permissões (14/12/2026)

- Os perfis técnicos foram consolidados em `administrator` e `user`.
  `0010_phase2_integrity_permissions.sql` mapeia `portal_admin` para
  `administrator` e `scale_manager`/`viewer` para `user`, altera o default,
  protege a unicidade do vínculo conta–militar e acrescenta autoria das
  gerações salvas. Registros antigos de Escalas sem autoria permanecem sem
  proprietário; somente Administrador pode editá-los.
- A matriz é aplicada no servidor: ambos os perfis consultam todos os
  registros e históricos; Usuário cria/edita/finaliza apenas rascunhos
  próprios; Administrador pode editar/finalizar qualquer rascunho aberto.
  Registros finalizados da Passagem são somente leitura para ambos.
  Contas, vínculos e cadastro central só podem ser alterados pelo
  Administrador. Usuário também pode revisar/decidir sobre suas próprias
  gerações; registros alheios são recusados pela API.
- A Passagem envia UUIDs e dados do formulário; snapshots de nome, nome
  completo, posto/graduação e categoria são resolvidos pelo servidor na
  criação e atualização. Divergências de snapshot, UUID inexistente,
  militar inativo ou incompatibilidade de função são recusados. Testes
  confirmaram adulteração de nome/posto/categoria, UUID ausente e
  atualização do snapshot depois de mudança no cadastro central.
- Criação de conta usa compensação para a escrita Better Auth fora da
  transação do Portal. Vínculo, perfil, estado ativo/inativo e auditoria
  de atualização são gravados atomicamente. Testes em PostgreSQL
  descartável injetaram falhas após a primeira escrita e confirmaram
  rollback/ausência de conta órfã ou sessão revogada parcialmente.
- Auditoria de militares e contas registra ator autenticado com UUID,
  perfil, rótulo e vínculo com militar quando disponível. O bootstrap usa
  o ator explícito `system:bootstrap`; nenhum ator foi inferido para eventos
  antigos.
- QIS, Avisos e designações manuais de Escalas permanecem em
  `localStorage`, sem conversão de dados. Como os registros locais não têm
  autoria confiável, Usuário consulta em modo somente leitura e apenas
  Administrador vê controles de alteração. Esse bloqueio é somente da
  interface e não é autorização de servidor; a migração para armazenamento
  compartilhado continua fora desta fase.
- `0010_phase2_integrity_permissions.sql` foi aplicada somente em
  PostgreSQL descartável e em schemas temporários dos testes. Não foi
  aplicada ao PostgreSQL local `portal_abm_dev`; dados e `.env`/
  `.env.local` locais não foram alterados. Antes de futura aplicação,
  revisar o bloqueio preventivo para vínculos conta–militar duplicados.
- O código atual já espera `administrator`/`user`. Se o app for iniciado
  antes da 0010, uma sessão de conta antiga pode ser autenticada, mas o
  perfil não será reconhecido: APIs protegidas respondem 403 e páginas
  administrativas redirecionam para `/acesso-negado`; a criação inicial com
  o novo perfil também não satisfaz o constraint antigo. Não usar o app com
  contas locais até aplicar a migração após autorização e backup.
- Verificações desta fase: ESLint, TypeScript após remover e regenerar
  `.next`, 54 testes de domínio, 4 testes de integração PostgreSQL e build
  passaram. Migrações e integração rodaram em container PostgreSQL 16
  descartável, com schemas temporários removidos. Nenhum arquivo Python foi
  alterado; testes Python não foram necessários.
- Não houve commit, push, merge, PR, migração no banco local, conversão de
  `localStorage` ou início da Fase 3. As correções administrativas de
  registros finalizados e a autorização institucional continuam pendentes.
