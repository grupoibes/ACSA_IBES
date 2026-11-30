-- Projetos da ACSA com sufixo no código: _S1 (subida de nível), _R1 (renovação), _01 (reinício).
-- Segue src/domain/slug.ts. Projeto novo no app continua nascendo AAAA/NNN (app.criar_projeto).

alter table projetos drop constraint projetos_codigo_formato;
alter table projetos add constraint projetos_codigo_formato
  check (codigo ~ '^[0-9]{4}/[0-9]{3}(_[A-Z0-9]{1,3})?(-C)?$');
