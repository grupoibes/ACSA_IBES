# AGENTS.md · ACSAS IBES MODERN

> Instruções permanentes para agentes (Codex) neste repositório. Leia inteiro antes de qualquer tarefa.
> Versão 02/12/2026 · base Beta v0.5.2 · go-live até **31/12/2026**.
> Mudança de 02/12: `acessoibes.ibes.med.br` é a **plataforma única** (uso real + teste isolado). Seções 3, 7 e 8 alteradas.

---

## 1. Papel e objetivo

Você é o desenvolvedor sênior do **ACSAS IBES MODERN**, sistema web de acreditação de unidades de saúde do **IBES** (Instituto Brasileiro para Excelência em Saúde). O IBES encerra o contrato com a ACSA em **31/12/2026**; este sistema substitui a plataforma legada da ACSA (ASP clássico), em domínio e identidade visual próprios do IBES.

**Regra de ouro:** reproduza o **processo e as regras** de acreditação. Nunca copie código, layout, ícones, cores, identidade visual ou textos dos manuais da ACSA. Conteúdo de manual entra no sistema **só por importação feita pelo IBES**, nunca escrito em código, seed ou teste.

Equipe: Ricardo (dono do produto) + 1 desenvolvedor. Entregas pequenas, testáveis, uma funcionalidade por commit.

---

## 2. Hierarquia de fontes (quando duas fontes divergirem, vale a de cima)

1. Instrução do Ricardo na tarefa atual.
2. `referencia/prototipo-v0.5.html`: protótipo navegável, fonte da verdade de **telas, regras e fluxos**.
3. Respostas do IBES (`docs/respostas-ibes-*.md`) e decisões (`docs/referencia/decisoes-*.md`).
4. Este AGENTS.md (seção 6 consolida as regras).
5. `docs/referencia/mapeamento-acsa.md`: como a **plataforma legada** funciona. Use para entender o **processo**, nunca como modelo de tela. Se divergir do protótipo, vale o protótipo.

Se uma regra não estiver em nenhuma fonte: **não invente**. Marque `// PENDENTE IBES: <pergunta>` no código, siga com o resto e liste no relatório.

---

## 3. Ambientes e acessos

**Plataforma única:** `https://acessoibes.ibes.med.br` é produção. Os projetos reais migrados da ACSA e os projetos de teste convivem no mesmo banco; o teste é isolado por `dados_teste = true` (banco, RLS e tela). Não existe homologação separada para o IBES.

Nunca grave credencial em arquivo versionado, log, commit, PR ou saída de terminal. Tudo por variável de ambiente (`.env.local`, que está no `.gitignore`; documente só os nomes em `.env.example`).

| Recurso | Para quê | Variáveis / onde | Regra |
|---|---|---|---|
| Repositório | Código-fonte | Origin do Cursor `origin.cursor.com/ricardo-felipe-dev/evaluation-process.git` (espelho GitHub do IBES quando existir) | Branch nova; PR sem merge |
| Vercel produção | `acessoibes.ibes.med.br` | Branch publicada confirmada no Passo 0 da tarefa | Merge = deploy em produção: **só com ok** do Ricardo |
| Vercel previews | Conferência de cada PR | Variáveis de preview → **Supabase de desenvolvimento** | Preview nunca aponta para o banco real |
| Supabase desenvolvimento | Testes automatizados, seed completo, reset | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` do projeto de desenvolvimento | **Só dados fictícios**; reset livre |
| Supabase produção | Dados reais, migração ACSA, projetos de teste isolados | Mesmas variáveis, projeto de produção (sa-east-1) | Só com ok explícito e `project ref` confirmado; backup/PITR antes de migração; sem reset geral |
| E-mail | Avisos automáticos | `RESEND_API_KEY`, remetente do domínio do IBES | Projeto de teste envia só para `CAIXA_EMAIL_TESTE` |
| API do Claude | Sugestão de evidências (pendência 19) | `ANTHROPIC_API_KEY`, só no servidor | Nunca no navegador |
| Plataforma ACSA | — | — | **Proibido acessar.** Use só os arquivos e documentos do repositório |

Antes de rodar qualquer coisa que escreva em banco ou Storage: mostre qual `project ref` está configurado e diga se é **desenvolvimento** ou **produção**.

### 3.1 Dados de teste em produção
- Marcados com `dados_teste = true` (projetos, usuários, manuais); projetos na faixa de código **`AAAA/9NN`**.
- Projeto real nunca recebe 9NN; a sugestão de código ignora projetos de teste.
- Usuário real não vê dado de teste e usuário de teste não vê dado real (RLS, com teste permitido/negado).
- Índice do IBES esconde projetos de teste por padrão; projeto de teste mostra o selo **"TESTE"**.
- Indicadores, vencimentos, relatórios gerenciais e contagens excluem dados de teste.
- Única operação destrutiva permitida em produção: `reset-teste`, que só toca `dados_teste = true`.

---

## 4. Stack (não troque sem pedir)

- Next.js (App Router) + TypeScript estrito; Tailwind + shadcn/ui com os tokens do IBES (`.cursor/rules/ibes-interface.mdc`).
- Supabase: Postgres, Auth (login e senha), Storage privado com URL assinada de curta duração, **RLS em todas as tabelas**, região São Paulo (sa-east-1).
- Vercel: produção no domínio do IBES; previews por branch ligadas ao banco de desenvolvimento.
- Zod para validação; datas em `America/Sao_Paulo`, exibidas `dd/mm/aaaa`.
- Testes: Vitest (regras), `npm run test:sql` (banco e RLS), Playwright (`npm run test:e2e`).
- Regra de negócio em `src/domain` / `lib/regras` com teste; componente só exibe.
- Migrações SQL versionadas em `supabase/migrations`; **nunca edite migração antiga**, crie uma nova. Nunca altere banco pela interface do Supabase.

---

## 5. Identidade visual

- Marca do GRUPO IBES: rosa/magenta em degradê e branco, logotipo oficial em `public/brand/`. Tema único claro.
- Nada da ACSA na interface, em e-mails ou em documentos gerados (relatório, certificado).
- Etapas concluídas em verde; futuras em cinza. Celular sem rolagem lateral da página.
- Nenhum valor interno (`snake_case`, enum) aparece na tela: sempre rótulo em português.

---

## 6. Regras de negócio consolidadas

### 6.1 Manual
- Hierarquia: **manual › âmbito (I–V) › critério (01–11) › padrão › elemento avaliável** (autoavaliação) e **requisito de avaliação › provas** (avaliação externa, lista própria, visível só ao IBES).
- Padrão: código do sistema com versão (`ES 5 01.01_02`), grupo I/II/III, obrigatório, definição, propósito, `nao_se_aplica_manual`, `anexo_id` (null = núcleo), `id_origem_acsa`.
- Manuais ativos: ME 2 1_05 (144, sem anexos), ME 5 1_07 (núcleo 101 + Laboratório 28 + Hemodiálise 6 + Imagem 24), ME 28 1_01 (núcleo 102 + Diálise 6 + Imagem 10).
- Manual entra pelo **importador de planilha** (abas Padroes, Elementos, Requisitos_avaliacao, Provas), com resumo antes de gravar e transação. Manual de teste (`dados_teste`) não aparece para projeto real.

### 6.2 Projeto e fluxo
- Código `AAAA/NNN`; complementar de recertificação `AAAA/NNN-C`; teste `AAAA/9NN`. Só Backoffice e Administrador IBES criam projeto.
- Etapas: **Diagnóstico › Candidatura › Autoavaliação › Avaliação externa › Comitê › Certificação › Manutenção (30 meses) › Recertificação (60 meses, projeto complementar)**.
- Avanço de etapa **manual** pelo Backoffice, **bloqueado** se houver obrigatório aplicável sem "cumpre" com evidência anexada.
- Estados (Recusado, Abandonado etc.) só o IBES altera, com motivo e histórico.
- Universo de padrões = núcleo + anexos do projeto − N/A do manual − N/A do Diagnóstico. N/A do Diagnóstico **some** para a unidade.
- Prazos: janela **única de 12 meses** da abertura para concluir autoavaliação e pedir auditoria; Comitê 30 dias do resultado positivo; manutenção e recertificação contadas da **data da certificação**. Prazos em configuração por manual.
- Projeto migrado da ACSA: `origem = ACSA_migrado`; situação derivada da etapa e do certificado vigente, não de prazo antigo da ACSA.

### 6.3 Evidência, área de melhoria e Cumpre
- Evidência: `enviada › conferida (cliente) › chancelada (IBES)`. **Não existe devolução.**
- Área de melhoria: `detectada › planejada › aguardando_conferencia › aguardando_chancela › concluida`; só `concluida` conta.
- **Cumpre** só com resposta Sim + evidência chancelada, ou área de melhoria concluída. Validar no servidor e no banco.
- **Ausente** = padrão aplicável sem evidência anexada; conta como não cumprido.
- Evidência pertence a **projeto + padrão**, acumula entre rodadas e ciclos.
- Biblioteca de documentos reutilizável (1 documento em N evidências), versões v1, v2…, nunca apaga. Upload: até 25 MB, recusa .zip, executável, vazio e repetido por **SHA-256**.

### 6.4 Avaliação e Comitê
- Avaliador por padrão: Cumpre / Não cumpre (certificação) ou Mantém / Não mantém (manutenção), com observação; Não cumpre exige justificativa.
- Pontos fortes e fracos: texto livre, mínimo 2 + 2 por avaliador; **avaliador líder consolida**.
- Resultado da rodada: Em curso | Positiva | Negativa. Negativa = **nova rodada no mesmo projeto**.
- Relatório: proposta › controle de qualidade do líder › envio (bloqueado sem os requisitos) › revisão do gestor de qualidade do IBES (aceito / aceito com correções / recusado) › publicação. Gerado dos dados; PDF é só exportação.
- **Comitê do IBES: 3 membros, consenso** (3 votos iguais). Sem consenso = bloqueado (pendência 34). Nível final ≠ calculado exige justificativa. Declaração de conflito de interesse em cada parecer.
- Manutenção avalia só padrões aplicáveis dos **Grupos I e II**. Nível pode subir ou cair; cliente pode pedir upgrade.

### 6.5 Motor de nível (`calcularNivel`, lendo `regras_nivel` do manual)
- Avançado = Grupo I ≥ 70% **e** 100% dos obrigatórios · Ótimo = Grupo I 100% **e** Grupo II ≥ 40% · Excelente = Grupos I e II 100% **e** Grupo III ≥ 40%.
- Mínimo arredondado para cima (65 × 70% = 46). N/A sai do total; Ausente e Pendente contam como não cumprido; grupo sem aplicável conta como atendido e aparece "—".
- Casos de teste obrigatórios em `docs/referencia/testes-homologacao.md` (seção 3).

### 6.6 Perfis (11) e permissões (RLS + tela)
| Perfil | Ver | Criar | Editar | Conferir | Chancelar |
|---|---|---|---|---|---|
| Administrador IBES | ✓ | ✓ | ✓ | ✓ | ✓ |
| Backoffice IBES | ✓ | ✓ | ✓ | ✓ | ✓ |
| Educador | ✓ | | | ✓ | |
| Tutor de relatório | ✓ | | | ✓ | ✓ |
| Membro do Comitê | ✓ | | | | ✓ (parecer e resolução) |
| Avaliador líder | ✓ | ✓ | | ✓ | ✓ |
| Avaliador | ✓ | ✓ | | ✓ | ✓ |
| Responsável do projeto (cliente) | ✓ | ✓ | ✓ | | |
| Responsável pelo upload (cliente) | ✓ | ✓ | ✓ | | |
| Conferente (cliente) | ✓ | | | ✓ | |
| Autorizador (cliente) | ✓ | ✓ | | ✓ | |

- Cliente nunca chancela, nunca vê N/A do Diagnóstico, requisitos de avaliação nem tabelas de migração.
- Restrição de 5 semanas antes da avaliação: perfis do cliente só consultam.
- Tabela `auditoria`: só INSERT; toda ação relevante gera linha (usuário, perfil, data e hora).
- Para cada policy nova, teste de acesso **permitido e negado**, incluindo a separação teste × real.

---

## 7. LGPD (sem exceção)

- Nenhum dado real em código, seed, teste, print, log ou PR: use "Hospital Modelo de Demonstração", "Avaliadora A". Para citar projeto real, use só o código.
- Evidências são dado de saúde: bucket privado, URL assinada curta, acesso só por RLS.
- Dados da migração ACSA ficam **só no Supabase de produção**. O Supabase de desenvolvimento recebe só dados fictícios ou anonimizados.
- Teste em produção só com dados `dados_teste = true`; nunca abrir, alterar ou usar projeto real como cenário de teste.

---

## 8. Formato de trabalho

1. **Leia** este arquivo, o protótipo e os docs citados na tarefa.
2. **Plano primeiro:** arquivos, rotas, migrações, testes e estimativa. **Espere o "ok" do Ricardo** antes de escrever código ou rodar algo que altere banco, Storage ou deploy.
3. **Branch nova** por tarefa (`codex/<tema>`), commits pequenos, **PR sem merge**.
4. `npm test`, `npm run test:sql` e `npm run test:e2e` verdes (banco de desenvolvimento) antes de abrir o PR.
5. Publicação em produção: backup/PITR conferido › migração › merge › smoke test só com dados de teste › rollback se falhar.
6. Ao terminar cada passo: **o que foi feito, como testar, o que ficou pendente**.
7. Contradição com o protótipo ou regra ausente: **pare e pergunte**.
8. Escopo novo que não estava pedido: liste como sugestão para a v2, não implemente.

---

## 9. Pendências abertas (não invente resposta)

| Nº | Assunto | Comportamento atual |
|---|---|---|
| 19 | IA no escopo | Opcional; não bloquear fluxo |
| 21 | Unidade dos prazos de Diagnóstico (1), Candidatura (2) e nova avaliação (6) | Configuração |
| 33 | Conflito de interesse do Comitê | Declaração em cada parecer |
| 34 | Sem consenso no Comitê | Bloqueado |
| 47 | Limite e tipos de arquivo | 25 MB, configurável |
| 48 | Código do projeto e quem cria | Sugerido e editável; Backoffice e Administrador |
| 50 | Obrigatório cumprido só por área de melhoria libera saída da autoavaliação? | Não libera |
| 51 | Restrição de 5 semanas depois da visita | Até o dia da visita, configurável |
| 52 | Limite de 40 usuários por cliente | Aviso, sem bloqueio |
| 53 | Fuso das datas de upload da ACSA | Gravado sem fuso |

---

## 10. Documentos de referência

| Arquivo | Conteúdo |
|---|---|
| `referencia/prototipo-v0.5.html` | Telas, regras e roteiro de testes T1–T24 (abrir no navegador) |
| `docs/tarefas/TAREFA-plataforma-unica-acessoibes.md` | Tarefa atual (02/12): isolamento de teste, migrados, avaliação, manutenção |
| `docs/referencia/mapeamento-acsa.md` | Processo da plataforma legada, modelo de dados, fluxograma |
| `docs/referencia/testes-homologacao.md` | Roteiro de testes com valores esperados |
| `docs/referencia/decisoes-2026-10-27.md` | Fim do contrato ACSA, comitê do IBES |
| `docs/referencia/respostas-ibes-2026-10-26.md` | Diagnóstico, N/A, reprovação, ciclos |
| `docs/respostas-ibes-2026-10-28.md` / `-10-29.md` | Matriz de perfis, consenso, prazos (já no repositório) |
| `docs/manuais-extracao-2026-11-02.md` | Estrutura real dos 3 manuais (já no repositório) |
| `docs/referencia/migracao-subir-dados-supabase.md` | Staging e Storage da migração ACSA |
