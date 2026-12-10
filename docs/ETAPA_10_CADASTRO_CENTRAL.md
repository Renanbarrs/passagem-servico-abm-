# Etapa 10 — Cadastro central de militares

> Relatório histórico da Etapa 10. As seções abaixo registram o escopo
> daquela etapa; etapas posteriores acrescentaram autenticação local,
> integração de seletores e persistência de rascunhos da Passagem. Consulte
> [`ESTADO_ATUAL_E_CONTINUIDADE.md`](./ESTADO_ATUAL_E_CONTINUIDADE.md) para
> o estado vigente.

## Escopo implementado

Foi preparada uma primeira camada de cadastro central compartilhável pelo
Portal ABM. A identidade é um UUID estável (`personnel.id`); nome completo,
nome de guerra, posto/graduação, identificador funcional opcional, data de
ingresso e situação ativa são dados globais. Inativar não exclui registros.
O identificador funcional é único sem diferenciar maiúsculas/minúsculas.
O posto ou graduação é selecionado entre as opções de Praça ou Oficial;
`personnel_ranks` associa cada opção à sua categoria e a chave estrangeira
impede gravar uma opção desconhecida.

Dados exclusivos de Escalas ficam em `personnel_eligibility_history`, com
vigência inicial/final e histórico de habilitações para Auxiliar e
Condutor. As datas são registradas automaticamente: uma alteração vale a
partir do dia do registro no fuso `America/Belem`, sem anteceder a data
de ingresso. Alterações no
mesmo dia preservam o evento de auditoria; edições de outros dados não
recriam uma habilitação inalterada. A regra do domínio e do banco exige
Auxiliar quando Condutor está habilitado. Férias e demais indisponibilidades ficam em
`personnel_unavailabilities`, separadas da habilitação e disponíveis para
consulta por outros módulos conforme autorização futura. Alterações são
registradas em `personnel_audit_events`.

| Grupo | Dados | Uso previsto |
|---|---|---|
| Global | UUID, nome completo, nome de guerra, posto/graduação, identificador funcional opcional, ingresso e situação | Identificação e seleção de militares em QIS, Passagem, Escalas e outros módulos |
| Específico de Escalas | Habilitações Auxiliar/Condutor com vigência | Verificar elegibilidade em determinado período |
| Compartilhável por módulos | Indisponibilidades com tipo, período e situação | Consultar férias, licenças, cursos e outras ausências segundo permissões |
| Auditoria | Ação e snapshots JSON anteriores/posteriores | Preservar a trilha de alterações administrativas |

O acesso a PostgreSQL foi separado em validação, repositório server-only e
rotas Next.js. A consulta `/api/admin/scale-eligibility` entrega dados
necessários à futura integração com Escalas sem incluir a observação
administrativa de indisponibilidades. Ela não chama o motor nem altera o
calendário.

## O que ainda não está integrado ou validado

- QIS, Passagem, Escalas e Avisos ainda usam seus próprios dados de
  demonstração. Eles não leem esses militares nem são convertidos
  automaticamente para UUIDs.
- A camada não é um sistema oficial: não há autenticação, autorização
  institucional, RLS, backup ou implantação aprovada. As APIs e a página
  existem apenas quando `NODE_ENV=development` e
  `ABM_DEV_ADMIN_ENABLED=true`, e o pool aceita somente PostgreSQL local
  `portal_abm_dev`.
- As migrações `0001`, `0002` e `0003` foram aplicadas no PostgreSQL local.
  O teste de integração valida o repositório em um esquema isolado; o fluxo
  completo pelo navegador com cadastro, recarga e férias ainda deve ser
  validado pelo usuário.
- A auditoria registra snapshots antes/depois, mas a interface não oferece
  consulta de auditoria. As alterações cadastrais preservam snapshots na
  auditoria; os módulos ainda precisam gravar seus próprios snapshots
  históricos ao serem migrados.
- As habilitações são versionadas no banco. Alterações que conflitariam
  com habilitações futuras já registradas são recusadas, para não apagar
  esses registros. As regras administrativas para alterações retroativas
  e efeitos sobre escalas já publicadas continuam pendentes.
- Indisponibilidades podem ser cadastradas, editadas e canceladas. A
  validação de períodos sobrepostos entre tipos distintos, anexos de
  comprovantes e revisão por outro usuário ainda não fazem parte desta
  etapa.

## Arquivos e responsabilidades

- `database/migrations/0002_shared_personnel.sql`: cadastro global,
  habilitações, indisponibilidades, índices, restrições e auditoria.
- `database/migrations/0003_personnel_ranks.sql`: catálogo de postos e
  graduações com categoria e restrição de integridade. Se já houver posto
  fora da lista, a migração é interrompida sem alterar o cadastro; é
  necessário revisar esses dados antes de aplicá-la.
- `src/lib/personnel/`: tipos, validação, conexão restrita ao banco local,
  repositório e política temporária de acesso administrativo.
- `src/app/api/admin/`: operações locais de cadastro, indisponibilidades e
  consulta de elegibilidade para Escalas.
- `src/app/administracao/militares/` e
  `src/components/personnel/`: tela administrativa compartilhada.
- `docker-compose.yml`, `.env.example` e `scripts/migrate.mjs`: ambiente
  PostgreSQL local e aplicação versionada de migrações.

## Preparar e verificar no Windows

Com Docker Desktop instalado e iniciado, abra PowerShell na pasta
`passagem-servico-abm` e execute:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
docker compose up -d
npm.cmd run db:migrate
npm.cmd run dev
```

Se `.env` ou `.env.local` já existir, não o sobrescreva: confira e ajuste
manualmente os valores locais necessários.

Abra `http://localhost:3000/administracao/militares`, cadastre um militar
fictício, recarregue a página e confirme que ele continua listado. Em
seguida, teste edição, inativação, habilitação e férias/indisponibilidade.
O banco usa a porta `127.0.0.1:54329`; `docker compose down` para o
container sem remover o volume local.

Verificações executadas nesta etapa:

- `npm.cmd run test:domain`: 8 testes aprovados.
- `npm.cmd run lint`: aprovado.
- `npm.cmd exec tsc -- --noEmit`: aprovado.
- `npm.cmd run build`: aprovado após tornar a página administrativa
  explicitamente dinâmica.
- `npm.cmd run test:integration`: teste de repositório no PostgreSQL local
  aprovado, incluindo categorias, preservação do histórico e conflitos.
  Cria e remove apenas um esquema temporário isolado para o teste.

## Próximos passos

1. Validar o fluxo pelo navegador: cadastrar militar fictício, recarregar,
   editar e registrar uma indisponibilidade.
2. Ampliar testes de integração para unicidade, indisponibilidades,
   cancelamento e persistência após recarregar.
3. Decidir autenticação e autorização antes de qualquer implantação além
   do computador local.
4. Migrar os seletores dos módulos gradualmente para UUIDs centrais e
   snapshots próprios, sem apagar nem reinterpretar dados demonstrativos.
5. Planejar separadamente o histórico operacional e contábil de Escalas,
   conforme `ETAPA_9_HISTORICO_CONTINUO.md`.

## Atualização posterior — integração dos seletores

Na etapa seguinte, foi criada a consulta local `GET /api/personnel/options`
com projeção mínima para seletores e filtros de categoria, habilitação e
disponibilidade por data. Passagem, Escalas, Abastecimentos, QIS e Avisos
passaram a usar essa fonte central; novas escolhas guardam UUID e snapshots.
Os dados antigos de `localStorage` continuam legíveis e não são associados
automaticamente por nome. Esses módulos ainda não persistem seus registros
operacionais no PostgreSQL. A conferência manual dos seletores no navegador
continua pendente.
