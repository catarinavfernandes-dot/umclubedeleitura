# Um Clube de Leitura

Site do clube: livros lidos mês a mês, livros nomeados que não ganharam, votações, nota do clube e do Goodreads, e votação ao vivo nos encontros.

É um site estático (GitHub Pages) com os dados no Supabase (plano gratuito).

## Configurar (uma vez)

1. **Supabase**: no projeto, abre o *SQL Editor* e corre, por esta ordem:
   - `supabase/schema.sql`
   - `supabase/seed.sql` (os livros importados da folha antiga)
   - `supabase/migracao-01.sql` (hora de fecho das urnas e fichas dos livros)
   - `supabase/migracao-02.sql` (código de administração separado e apagar votações; no fim troca o código em `set_admin_code`)
   - `select set_club_code('o-vosso-codigo');` com o código que querem usar
2. **config.js**: põe o *Project URL* e a *publishable/anon key* (Project Settings → API). A chave pode ser pública: ler é livre, escrever exige o código do clube.
3. **GitHub Pages**: em Settings → Pages, escolhe *Deploy from a branch*, ramo `main`, pasta `/ (root)`. O repositório tem de ser público no plano gratuito do GitHub.

A tarefa em `.github/workflows/keepalive.yml` faz um pedido ao Supabase de 3 em 3 dias para o projeto não pausar.

## Usar

- **Lidos**: os livros escolhidos, por ano e mês. Toca num livro para ver pontuações, votos e os outros nomeados desse mês.
- **Nomeados**: todos os livros que foram a votos e não ganharam, com quantas vezes já foram nomeados.
- **Votações**: os resultados de cada mês.
- **Encontro**: com o código de administração abre-se a votação do mês, juntam-se os livros, cada uma vota no telemóvel e os resultados aparecem ao vivo. Ao fechar, o livro escolhido passa para *Lidos* e os outros para *Nomeados*.
- **🔒**: com o código, qualquer livro pode ser editado (nota do Goodreads, votos, nota do clube, capa, notas) e cada sócia pode pontuar os livros lidos.

Para mudar o código: `select set_club_code('novo-codigo');` no SQL Editor.
