# Especificação funcional --- Portal ABM

## 1. Objetivo e estado

O Portal ABM deve reunir a Passagem de Serviço e os módulos internos de
QIS, Escalas de Serviço e Avisos e Determinações.

Documentos anteriores citam os protótipos HTML v0.8 (visual) e v0.6
(funcional da Passagem), mas esses arquivos não estão presentes no checkout
atual. Esta especificação descreve o comportamento esperado; não significa
que todas as funcionalidades existam no projeto Next.js.

A aplicação Next.js atualmente tem página inicial, shell de navegação,
QIS demonstrativo com dados locais e Passagem com cinco etapas, rascunhos
persistentes e finalização relacional somente no PostgreSQL local de
desenvolvimento. A finalização local bloqueia a edição comum, mas não
finaliza oficialmente o serviço. A aplicação também tem
calendário e designações manuais locais de Escalas, integração experimental
do motor com rascunhos, revisão e decisões simuladas persistidas no
PostgreSQL, além do mural local de Avisos. Cadastro central de militares,
Better Auth e permissões no servidor existem somente para desenvolvimento.
Não há identidade institucional, publicação oficial, upload de comprovantes
ou integração de PDFs assinados. QIS, Avisos e designações manuais continuam
no armazenamento local; rascunhos da Passagem e Escalas não têm efeito
institucional.

## 2. Perfis e participantes

O portal tem somente dois perfis de acesso:

### Usuário da ABM

-   Consulta QIS e histórico publicado.
-   Consulta escalas e o mural.
-   Inicia e preenche uma passagem e consulta histórico e relatórios
    conforme as permissões institucionais aprovadas.
-   Pode publicar avisos e determinações oficiais.

### Administrador

-   Gerencia cadastros administrativos, militares e oficiais.
-   Gerencia designações das escalas.
-   Cria, edita, revisa e publica versões do QIS.
-   Corrige passagens finalizadas mediante justificativa e auditoria.

Oficial de Dia, Auxiliar de Dia, Condutor e responsáveis por
abastecimentos, QIS e publicações são militares da ABM cadastrados no
sistema, não perfis de acesso adicionais. Campos de nomes/responsáveis
devem oferecer busca na lista de militares. A lista pode ser filtrada
pela função: Oficiais para Oficial de Dia e praças para Auxiliar,
Condutor e responsável pelo abastecimento; campos gerais de
responsabilidade/publicação podem consultar todos os militares. Nome
selecionado deve ser copiado para o registro histórico. Oficial externo
continua permitido somente no campo de Oficial de Dia, conforme regra
específica. O seletor de perfis do protótipo é demonstrativo e não
representa autenticação ou autorização institucionais. No desenvolvimento
local, os únicos perfis técnicos atuais são `administrator` e `user`;
`portal_admin`, `scale_manager` e `viewer` foram substituídos pela migração
0010. Esses nomes técnicos não substituem os dois perfis institucionais
previstos nem delegam autoridade. Não criar perfis adicionais de publicador,
Auxiliar ou Condutor.

## 3. Navegação e início

-   Navegação principal: Início, QIS, Escalas de Serviço, Avisos e
    Determinações e grupo expansível de Passagem de Serviço.
-   Grupo Passagem: Nova passagem, Histórico, Viaturas, Abastecimentos,
    Alterações e Administração.
-   Indicar a seção ativa e adaptar a navegação a celular e computador.
-   Administração é uma área do administrador. Ocultar uma opção na
    interface não substitui autorização no servidor.
-   O início pode mostrar resumos de passagens finalizadas, QIS
    disponíveis, escala de hoje e publicações ativas quando existirem
    dados disponíveis. Não apresentar valores fictícios como indicadores
    oficiais; identificar dados demonstrativos.

## 4. QIS

-   A tela de consulta disponível atualmente demonstra apenas o formato
    semanal com conteúdo fictício claramente identificado; não exibe
    QIS oficial nem importa os PDFs usados como referência.
-   A tela usa a sessão local real do Portal, sem seletor ou alternância
    demonstrativa de perfil. QIS continua em `localStorage`; somente a
    interface do Administrador permite alterar registros, pois os dados
    locais não têm proprietário confiável. Essa regra de interface não
    substitui autorização de servidor nem publicação oficial.
-   Cada QIS guarda período inicial/final, responsável e linhas de
    horário compartilhadas pelos cinco dias úteis. Cada linha contém
    uma célula de atividade por dia, com tema, uniforme, local,
    frente/responsável e observações.
-   Os tipos do QIS e a interface de `QisRepository` estão separados da
    tela. `LocalStorageQisRepository` salva os dados somente no
    navegador, para teste; uma futura implementação poderá substituir
    esse adaptador pelo banco sem concentrar persistência na interface.
-   A demonstração permite salvar rascunhos e publicar snapshots locais.
    Pede apenas um nome fictício de PDF terminado em `.pdf`; não recebe o
    arquivo, não valida assinatura e não publica um QIS oficialmente.
-   Editar um QIS já publicado cria uma revisão em rascunho e preserva
    as versões publicadas anteriores.
-   Exibir e editar a rotina semanal diretamente em uma tabela HTML no
    portal, com horários nas linhas e segunda a sexta nas colunas.
    Em telas estreitas, a tabela deve rolar horizontalmente dentro do
    próprio contêiner, sem alargar a página.
-   O administrador pode criar QIS a partir de modelo, editar período e
    responsável, salvar rascunho e adicionar, remover ou reordenar
    linhas de horário. O modelo demonstrativo inicia com as faixas
    09h–10h30, 10h45–12h, 12h–13h (intervalo), 13h–15h e 15h–17h; deve
    ser possível inserir, por exemplo, uma faixa extra 07h30–09h.
-   O período deve ser sempre uma semana completa, de segunda a
    sexta-feira. Ao criar um QIS, sugerir a semana atual; ao escolher
    qualquer dia em um calendário mensal, destacar os dias úteis da
    semana correspondente e ajustar o período para a segunda e a
    sexta-feira. Não permitir salvar rascunho ou publicar período fora
    dessa regra. As opções de consulta devem mostrar o intervalo completo
    (segunda a sexta) de cada QIS publicado.
-   Não permitir dois registros independentes de QIS para a mesma semana.
    Ao encontrar um período ocupado, informar que já existe QIS e oferecer
    abrir o registro existente ou selecionar outra semana. Edições e novas
    versões do mesmo registro permanecem permitidas; os snapshots
    publicados anteriores não devem ser substituídos.
-   Cada célula de atividade pode editar tema, uniforme, local,
    frente/responsável e observações. Tema, uniforme, local e
    frente/responsável oferecem sugestões genéricas selecionáveis, sem
    impedir texto livre; observações continuam livres. As sugestões não
    devem ser interpretadas como programação oficial.
-   O responsável pelo QIS deve ser selecionado na lista de militares
    cadastrados; o rascunho não salva nome fora da lista e a versão
    publicada guarda o nome como snapshot.
-   O intervalo é uma linha especial compartilhada visualmente pelos
    cinco dias. Os horários e conteúdos pré-preenchidos são editáveis e
    servem somente como modelo fictício.
-   O sistema pode gerar minuta para assinatura, mas não simula nem
    valida assinatura oficial.
-   Na aplicação oficial, o administrador deve anexar o PDF assinado
    antes de publicar; sem arquivo real e autorização no servidor,
    bloquear a publicação. A simulação atual não satisfaz esse requisito.
-   Uma alteração publicada cria uma nova versão e preserva a rotina e
    o arquivo anteriores. O PDF assinado é complementar e nunca
    substitui a rotina visível no portal.
-   Permitir expandir semanas anteriores para consulta do histórico
    quando houver QIS publicados. Até a integração desses dados, exibir
    estado vazio sem inventar histórico.

## 5. Escalas de Serviço

-   Exibir calendário mensal compacto.
-   Ao selecionar uma data, mostrar Oficial de Dia, Auxiliar de Dia,
    Condutor e observações.
-   Na interface atual, designações manuais continuam em armazenamento
    local. O gerador experimental chama o motor Python em
    `escala-engine/` por um adaptador local, com candidatos fictícios
    consultados no cadastro central.
-   Como designações manuais antigas não têm autoria confiável, somente
    Administrador pode alterá-las na interface atual. O bloqueio é local à
    interface e não substitui autorização de servidor enquanto os dados
    permanecerem no `localStorage`.
-   Resultados só são salvos como rascunhos por ação explícita. Revisão,
    decisões experimentais e autoria autenticada são persistidas no
    PostgreSQL local; aprovação/rejeição não publica escalas nem altera
    qualidade matemática, designações oficiais ou K/B.
-   O Oficial de Dia permanece manual, selecionado entre oficiais
    cadastrados no Portal; ele não faz parte do problema de otimização.
-   A primeira fase formaliza a justiça total e por função conforme os
    pesos definidos. A distribuição semanal é uma segunda prioridade
    lexicográfica: dentro de semanas civis de segunda a domingo, compara
    a carga total e cada função com as oportunidades proporcionais à
    elegibilidade/disponibilidade de cada dia. A justiça global continua
    prioritária; a concentração semanal só desempata escalas com o mesmo
    ótimo global. Somente as datas geradas entram nessa comparação;
    expectativas históricas semanais não são recebidas pelo contrato.
    Como terceira prioridade, prefere intervalos de oito dias entre datas
    de serviço. Pares a 4–7 dias recebem penalidade `8 - diferença_em_dias`;
    a regra dura de quatro dias não muda. A execução histórica (`actual`)
    determina o intervalo com a próxima designação. O bônus de retorno
    após indisponibilidade permanece pendente de definição matemática.
    Venda e
    permuta separam crédito original da execução efetiva: o crédito de
    justiça não muda e o descanso considera quem serviu.
-   Qualquer publicação futura no calendário oficial exige autorização,
    confirmação e persistência institucional; o fluxo atual é local e
    experimental.
-   A rota `/escalas` guarda designações manuais no `localStorage`. As APIs
    administrativas usam Better Auth e verificam permissões no servidor
    somente no ambiente local de desenvolvimento.
-   Os seletores novos consultam o cadastro central e guardam UUIDs e
    snapshots; registros antigos sem UUID continuam legíveis sem
    associação automática por comparação de nomes.
-   Na passagem, buscar designações pela data inicial e preencher
    sugestões editáveis. Quando não houver escala, informar isso e
    manter os campos editáveis.
-   Se a data inicial mudar antes de iniciar/continuar a passagem,
    atualizar a sugestão. Copiar os nomes para a passagem iniciada;
    alterações posteriores no calendário não modificam registros
    históricos.

## 6. Avisos e Determinações

-   Abrir diretamente o mural de publicações em `/avisos`; abrir o
    formulário somente após ação explícita de adicionar publicação.
-   Exibir tipo, categoria, título, texto, autor, data de publicação,
    validade e anexos quando existirem.
-   Permitir fixar publicações, pesquisar e filtrar por tipo; ordenar
    por fixadas e recentes.
-   O formulário oferece Aviso ou Determinação oficial, título, texto,
    categoria, validade e anexo.
-   O responsável/autor da publicação deve ser selecionado na lista de
    militares cadastrados. O nome selecionado deve permanecer como
    snapshot histórico, mesmo que o cadastro seja alterado depois; texto
    livre que não corresponda a militar cadastrado não pode ser publicado.
-   A aplicação guarda avisos e determinações demonstrativos no
    `localStorage`. Como os registros antigos não têm autoria confiável,
    somente Administrador pode alterá-los na interface atual; Usuário
    consulta. Isso não representa autorização de servidor nem publicação
    oficial.
-   A seleção de arquivo no protótipo apenas demonstra o campo: o
    conteúdo não é enviado ou guardado. A validação real de arquivo,
    armazenamento privado e autorização devem ser implementados no
    servidor antes de uso real.
-   Enquanto a política de histórico não for definida, publicações cuja
    validade terminou continuam no mural com indicação visual de
    validade encerrada.
-   Qualquer usuário pode publicar qualquer um dos dois tipos. Essa
    regra substitui textos antigos do protótipo que restrinjam a
    publicação de determinações a usuários autorizados.
-   O mural atual continua em `localStorage` e não tem proprietário local
    confiável. Até a Fase 4, somente Administrador pode alterá-lo nesta
    interface; isso não implementa publicação oficial nem autorização de
    servidor. A regra institucional de publicação por qualquer usuário
    permanece para o fluxo oficial futuro.
-   O usuário pode editar ou excluir as próprias publicações conforme
    regras aprovadas. A autorização de ações sobre publicações de
    terceiros precisa ser aplicada no servidor.
-   Ao cancelar a criação, retornar ao mural; após publicar, atualizar a
    lista.
-   A política de histórico para publicações expiradas ainda precisa
    ser decidida antes da persistência definitiva.

## 7. Nova Passagem de Serviço

O fluxo previsto tem cinco etapas:

1.  **Dados gerais:** datas e horários de início/término, Oficial de
    Dia, Auxiliar de Dia e Condutor.
2.  **Viaturas:** condição, hodômetros, tanque e observações de cada
    viatura.
3.  **Abastecimentos:** zero ou mais lançamentos, com comprovantes
    opcionais.
4.  **Alterações e providências:** ocorrências, confirmação de
    `Sem alteração` e campos opcionais por setor fazem parte do rascunho.
5.  **Conferência:** exibe resumo e pendências. No desenvolvimento local,
    o proprietário pode confirmar a finalização e gravar um registro
    completo relacional; o Administrador também pode finalizar rascunhos
    ainda abertos de outras contas. Isso não finaliza oficialmente o serviço.

Etapas anteriores já liberadas podem ser abertas sem perder os dados;
uma etapa futura só é liberada após validação da etapa anterior. Em
telas pequenas, o indicador de etapas pode rolar horizontalmente e deve
permanecer legível e utilizável por toque e teclado.

Ambos os perfis consultam todos os rascunhos no PostgreSQL local. `user`
pode criar, editar e finalizar somente registros próprios; `administrator`
pode editar/finalizar qualquer rascunho ainda aberto. A decisão de acesso é
feita no servidor. Registros finalizados são somente leitura para ambos;
correções administrativas auditadas continuam pendentes. `/historico` lista
rascunhos e passagens finalizadas locais para os dois perfis, mantendo os
finalizados em somente leitura.
Correções administrativas auditadas e finalização oficial continuam
pendentes e exigem decisões institucionais.

### Dados gerais

-   Registrar data e horário iniciais e finais, Oficial de Dia,
    Auxiliar de Dia e Condutor.
-   Exigir datas e horários válidos no formato do formulário.
-   Data final não pode anteceder a inicial; no mesmo dia, horário final
    não pode anteceder o inicial.
-   Os nomes podem ser sugeridos pela escala, mas são cópias editáveis
    da passagem.
-   Oficial externo pode ser informado por texto.

### Viaturas

-   Viaturas fixas: `APS-112` (Ford Ka, gasolina) e `AR-99` (L200
    Triton, Diesel S10).
-   Registrar situação (`Operacional` ou `Baixada`), hodômetro inicial
    e final, nível do tanque e observações.
-   Operacional exige os dois hodômetros e nível do tanque. Baixada
    exige justificativa nas observações.
-   Hodômetro final não pode ser menor que inicial. Distância é final
    menos inicial somente quando ambos forem inteiros não negativos e
    representáveis com segurança.
-   Hodômetro inicial pode ser sugerido do último serviço finalizado,
    mas continua editável e deve ser validado.
-   Opções de tanque do protótipo: `CHEIO`, `↑ 3/4`, `3/4`, `↓ 3/4`,
    `2/4 (meio)` e `1/4`.

### Abastecimentos

-   Um serviço pode ter zero ou mais abastecimentos, inclusive mais de
    um por viatura.
-   Cada lançamento registra viatura, data, horário, responsável,
    hodômetro, litros, valor em reais, saldo informado e foto opcional
    do comprovante.
-   Responsável é selecionado por busca na mesma lista de militares do
    Auxiliar e Condutor conforme elegibilidade definida no cadastro. A
    opção deve corresponder a um militar registrado, não a texto livre.
-   Valores numéricos não podem ser negativos. Aceitar vírgula ou ponto
    decimal ao digitar, normalizar antes de armazenar e apresentar
    formato brasileiro. Limitar litros a três casas decimais e valor e
    saldo a duas; rejeitar precisão excedente, sem arredondamento
    silencioso.
-   Hodômetro do abastecimento deve ser coerente com o intervalo da
    viatura quando disponível.
-   Data e horário do abastecimento devem ser válidos e estar dentro do
    período da passagem. A conferência deve revalidar período e
    hodômetro caso os dados gerais ou da viatura mudem depois do
    lançamento.
-   Comprovantes devem ficar em armazenamento privado na aplicação
    final. Validar formato e tamanho no servidor e guardar no banco
    apenas metadados e referência segura.
-   Na aplicação atual, o formulário de lançamento permanece visível
    enquanto a etapa está aberta; após validação e adição, o resumo do
    abastecimento aparece abaixo. A seleção de comprovante é somente
    demonstrativa: não envia nem armazena o arquivo.

### Alterações, providências e MOP

-   Na aplicação Next.js, a etapa Alterações aceita ocorrências com
    categoria, data e horário opcionais e descrição; permite remover
    lançamentos. A confirmação de `Sem alteração` gera o texto exato
    `O serviço transcorreu sem alterações` e não pode coexistir com
    ocorrências. Esses dados são persistidos somente quando o usuário
    salva o rascunho local.
-   A demonstração também oferece campos opcionais de providências para
    Frota, Patrimônio e Pessoal. A seção começa recolhida e pode ser
    expandida pelo título; usa o controle nativo de detalhes, acessível
    por mouse e teclado. Os campos são incluídos no rascunho local.
-   A etapa de conferência Next.js mostra dados gerais, viaturas,
    abastecimentos, alterações e providências, com atalhos para voltar
    às etapas de edição e revalidação das regras obrigatórias.
-   Quando as validações obrigatórias estão atendidas, `user` pode finalizar
    o próprio rascunho e `administrator` pode finalizar qualquer rascunho
    ainda aberto, sempre após confirmação explícita. O servidor revalida o
    estado persistido, grava as tabelas completas em transação e bloqueia
    edição comum também após recarregar a página. Registros finalizados são
    somente leitura para todos. Isso é somente um estado local de
    desenvolvimento, sem finalização institucional.
-   Persistência de rascunhos está implementada no PostgreSQL local;
    finalização local relacional está implementada. Finalização oficial e
    auditoria de correções administrativas ainda não estão implementadas.
-   Categorias padrão: `Viaturas`, `Patrimônio`, `Pessoal`,
    `Instalações`, `Instruções e atividades` e `Outros`.
-   Cada ocorrência real registra categoria, data/horário quando
    aplicável e descrição. Datas e horários informados devem ser válidos.
-   `Sem alteração` é opção especial única: ao confirmar, criar texto
    exato `O serviço transcorreu sem alterações`, sem exigir horário ou
    descrição.
-   Não permitir coexistência de `Sem alteração` e ocorrências reais.
    A passagem exige ao menos uma ocorrência ou essa confirmação.
-   Administrador não pode cadastrar segunda opção `Sem alteração`.
-   Preservar providências por setor.
-   MOP existe apenas como seção provisória independente; não inventar
    sua finalidade nem misturá-la às viaturas sem confirmação.

## 8. Histórico, relatórios e correções

-   Preservar histórico, visualização detalhada e PDF individual.
-   Preservar relatórios por período de Viaturas/quilometragem,
    Abastecimentos e Alterações.
-   Filtros começam sem restrição de período; alterações nos campos só
    afetam resultados e PDFs depois de `Aplicar filtros`.
    `Limpar filtros` restaura o histórico completo.
-   Se data inicial for posterior à final, impedir consulta e informar
    o erro. Indicar claramente quando não houver resultados. PDFs devem
    refletir os filtros aplicados, sem inventar dados.
-   PDF individual inclui dados gerais, viaturas, abastecimentos,
    alterações, providências, seção MOP e auditoria, além de
    comprovantes disponíveis conforme permissões.
-   Estratégia de geração de PDFs para a aplicação final ainda precisa
    ser escolhida.
-   Após finalização, bloquear edição comum. Correção administrativa
    exige justificativa e registra autor, data/hora, campo, valor
    anterior e novo valor em trilha persistente de auditoria.
-   Mudanças em listas administráveis não podem reescrever nomes ou
    registros históricos.

## 9. Persistência e segurança

-   PostgreSQL local e Better Auth estão configurados para
    desenvolvimento. A migração 0008 salva rascunhos parciais em tabela
    separada das passagens completas; isso não é persistência institucional.
-   QIS, designações manuais de Escalas e Avisos continuam locais. Não há
    armazenamento privado de comprovantes, RLS, identidade institucional,
    backup ou hospedagem de produção.
-   Continuar validando arquitetura e permissões com dados fictícios;
    não considerar rascunhos locais como registros oficiais.
-   Separar interface, regras de negócio e acesso a dados; validar no
    servidor e no banco. Não confiar apenas em controles do navegador.
-   Proteger arquivos em armazenamento privado, validar tipo e tamanho,
    e autorizar acesso no servidor.
-   Antes de uso real, revisar permissões, logs de auditoria, backup,
    recuperação, privacidade e autorização institucional.
-   Usar somente dados fictícios até que o sistema seja autorizado,
    protegido e testado.
