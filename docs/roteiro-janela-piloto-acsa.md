# Janela do piloto ACSA · PR #6

**Etapa B bloqueada.** Comandos futuros, somente após autorização expressa de Ricardo. Parar a cada erro. PowerShell 7.3+, na raiz do checkout revisado do PR, com Node, Python, GitHub CLI e ferramentas PostgreSQL. Não executar em lote.

## 1. Dia anterior ou horas antes

Confirmar o projeto de produção rkrjmsenzgyjeplsebxb. Baixar a CA do painel Supabase. Injetar no processo, pelo cofre, ACSA_HISTORICO_PROD_URL (URI PostgreSQL, senha codificada, banco /postgres, porta 5432, somente sslmode=verify-full e sslrootcert com caminho absoluto codificado na URL). Usar postgres em db.rkrjmsenzgyjeplsebxb.supabase.co ou postgres.rkrjmsenzgyjeplsebxb no pooler de sessão do projeto. Sem SET ROLE. Definir ACSA_HISTORICO_STORAGE_PROD_URL como https://rkrjmsenzgyjeplsebxb.supabase.co e injetar ACSA_HISTORICO_STORAGE_PROD_KEY só para a carga e conferência. Nunca imprimir URLs de banco.

A aplicação lê ACSAS_DATABASE_URL em src/lib/persistencia/obter.ts. Conferir no cofre e na configuração Production da Vercel qual conta atende essa variável e os demais consumidores. Se não for possível confirmar, considerar a senha compartilhada. **Não trocar a senha do postgres ao encerrar a janela.** Trocar apenas no banco pode derrubar a plataforma. Se a rotação for obrigatória, planejar manutenção separada, preparar a nova URI em todos os consumidores e na Vercel, pausar o tráfego, rotacionar no Supabase, ativar as novas configurações com novo deploy autorizado, testar novas conexões, login e leitura antes de reabrir. Se falhar, manter a manutenção e recuperar banco e consumidores em conjunto.

Definir ACSA_BASE (pasta que contém projetos e _supabase), ACSA_CSV (passo1-simulacao.csv aprovado) e ACSA_BACKUP (diretório privado, protegido, fora do repositório e de sincronização pública).

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$ref = 'rkrjmsenzgyjeplsebxb'
$base = (Resolve-Path $env:ACSA_BASE).Path
$csv = (Resolve-Path $env:ACSA_CSV).Path
$dir = (Resolve-Path $env:ACSA_BACKUP).Path
$cli = 'scripts/importar-historico-acsa.mjs'
node $cli $base '2025/005_R1' --testar-conexao $ref
~~~

O teste valida destino, certificado e sessão antes da migração. Repetir se mudar a conexão. Não prosseguir em caso de falha.

## 2. Backup obrigatório antes de abrir a janela

Suspender alterações concorrentes. Usar a mesma conexão direta ou de sessão. O backup diário não substitui o dump. Guardar também o inventário e o hash. O dump do banco não inclui os bytes do Storage.

~~~powershell
node $cli $base '2025/005_R1' --testar-conexao $ref
$uri = [uri]$env:ACSA_HISTORICO_PROD_URL
$env:PGHOST = $uri.Host
$env:PGPORT = '5432'
$env:PGDATABASE = 'postgres'
$env:PGUSER = $uri.UserInfo.Split(':',2)[0]
$env:PGPASSWORD = [uri]::UnescapeDataString($uri.UserInfo.Split(':',2)[1])
$env:PGSSLMODE = 'verify-full'
$env:PGSSLROOTCERT = [System.Web.HttpUtility]::ParseQueryString($uri.Query)['sslrootcert']
if ($env:PGHOSTADDR -or $env:PGSERVICE -or $env:PGOPTIONS) { throw 'Limpar parâmetros externos do libpq' }
if ((psql -XAt -v ON_ERROR_STOP=1 -c "select session_user='postgres' and current_user='postgres' and current_setting('role')='none'") -ne 't') { throw 'Sessão incorreta' }
$major = [math]::Floor([int](psql -XAt -v ON_ERROR_STOP=1 -c 'show server_version_num') / 10000)
foreach ($bin in 'pg_dump','pg_restore','psql') {
  if ((& $bin --version) -notmatch "PostgreSQL\) $major\.") { throw "Versão incompatível de $bin" }
}
$dump = Join-Path $dir ("piloto-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".dump")
pg_dump --format=custom --file=$dump
pg_restore --list $dump | Set-Content "$dump.list"
if (!(Select-String -LiteralPath "$dump.list" -Pattern 'TABLE DATA public projetos ')) { throw 'Dump incompleto' }
Get-FileHash $dump | Format-List
Get-Content "$dump.list" | Select-String 'TABLE DATA public (documentos|projetos|evidencias) '
~~~

Conferir o inventário completo e a legibilidade do arquivo. Sem dump conferido, parar.

## 3. Migração e histórico

Comparar as 28 versões anteriores com o histórico Supabase e conferir o formato do registro anterior. Se o histórico usar outra convenção, parar e conciliar. O registro guarda o SQL integral em um elemento de statements. O bloco mantém o BEGIN e o limite de trava originais e coloca o registro antes do único COMMIT. Erro em qualquer etapa cancela a transação.

~~~powershell
$hist = 'supabase_migrations.schema_migrations'
$prev = @(Get-ChildItem supabase/migrations/*.sql | Sort-Object Name | ForEach-Object { $_.Name.Split('_')[0] } | Where-Object { $_ -lt '20261228000001' })
$real = @(psql -XAt -v ON_ERROR_STOP=1 -c "select version from $hist order by version")
if ($prev.Count -ne 28 -or (Compare-Object $prev $real)) { throw 'Histórico divergente' }
psql -X -v ON_ERROR_STOP=1 -c "select version,name,cardinality(statements) from $hist order by version desc limit 3"
~~~

~~~powershell
$sql = Get-Content supabase/migrations/20261228000001_historico_acsa.sql -Raw -Encoding utf8
if ($sql -cnotmatch 'commit;\s*$' -or $sql.Contains('$acsa$')) { throw 'Revisar transação' }
$registro = "insert into $hist(version,name,statements) values ('20261228000001','historico_acsa',array[`$acsa`$$sql`$acsa`$]);"
$arquivo = Join-Path $dir 'piloto-transacao.sql'
($sql.Substring(0,$sql.LastIndexOf('commit;')) + $registro + "`ncommit;") | Set-Content $arquivo -Encoding utf8NoBOM
$env:PGCLIENTENCODING = 'UTF8'
psql -X -v ON_ERROR_STOP=1 -f $arquivo
psql -X -v ON_ERROR_STOP=1 -c "select version,name from $hist where version='20261228000001'"
~~~

## 4. Publicação antes da carga

Somente com aprovação de merge e deploy, conferir o SHA revisado e a integração da main com a Vercel. O merge dispara a publicação de produção. Aguardar Ready para o commit resultante e conferir a URL oficial. Sem publicação saudável, não carregar.

~~~powershell
gh pr checks 6
gh pr merge 6 --merge --match-head-commit (git rev-parse HEAD)
gh pr view 6 --json mergeCommit,state
~~~

Em projeto de teste sem histórico, conferir login, biblioteca, padrões e a mensagem “Nenhum ciclo histórico registrado.”. Verificar ausência de controles de edição no histórico.

## 5. Um projeto por vez

Selecionar **uma linha por vez**, na ordem abaixo. Usar identificadores inéditos. Conservar o mesmo lote se houve rollback confirmado.

~~~powershell
$codigo = '2025/005_R1'; $lote = 'piloto-005-R1-01'
~~~
~~~powershell
$codigo = '2025/004'; $lote = 'piloto-004-01'
~~~
~~~powershell
$codigo = '2017/001'; $lote = 'piloto-001-01'
~~~

Para cada seleção, simular em READ ONLY e conferir o plano e as diferenças. Os vetores seguem a ordem inserir, completar, pular, enviar, com_data, sem_data, datas_invalidas.

~~~powershell
node $cli $base $codigo --simular-producao $ref $lote $csv
~~~

Só aceitar redução de enviar em storage_relatorios por retomada verificada. Digitar APLICAR seguido do código e lote separados por espaço após revisar a saída.

~~~powershell
node $cli $base $codigo --aplicar-producao $ref $lote $csv
~~~

Se a transação falhar após o envio, simular de novo. Com rollback confirmado, repetir a aplicação. O executor confere ID, tamanho e SHA-256 antes de reutilizar objetos. Em caso de commit incerto, conferir antes de tentar de novo.

~~~powershell
node $cli $base $codigo --conferir-producao $ref
~~~

Exigir zero inserir, completar e enviar. A conferência baixa em memória os relatórios disponíveis, incluindo os cinco de 2025/004, verifica tamanho e SHA-256 e não grava. Conferir na tela como IBES e cliente membro, validar isolamento do cliente externo, biblioteca, ciclos, documentos indisponíveis e relatórios. Só avançar após aprovação do projeto atual.

## 6. Aceite ou desfazimento

Registrar o aceite de Ricardo ou, com autorização, selecionar novamente código e lote afetados na ordem inversa da carga. Digitar DESFAZER seguido do código e lote.

~~~powershell
node $cli $base $codigo --desfazer-producao $ref $lote
node $cli $base $codigo --simular-producao $ref $lote $csv
~~~

Conferir total e alterações por tabela, plano e tela. Dependência ou alteração posterior exige interrupção. O desfazimento preserva auditoria, lotes e objetos do Storage. Conciliar os arquivos sem exclusão automática. Não reverter o esquema com a tela dependente publicada ou lotes ativos. Revogar somente chaves exclusivas da janela e encerrar o processo com as variáveis sensíveis.
