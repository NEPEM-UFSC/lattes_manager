# Histórico de versões

## Não publicado

### Ferramentas
- Busca no topo da tela de Ferramentas: filtra por nome, descrição e seção enquanto você digita (sem diferenciar acentos, várias palavras), realça os termos encontrados e mostra quantas ferramentas correspondem; Enter abre a primeira e Esc limpa.

### Leitura de PDFs no cadastro de produções
- **Certificados** (de apresentação de trabalho, pôster, palestra…) são reconhecidos: o título do trabalho, os autores, o evento, a modalidade (pôster/oral) e o ano do evento são lidos do texto do certificado, o tipo sugerido passa a ser “Trabalhos/palestras” (ou “Cursos”, para curso ministrado) e a Crossref não é consultada. Antes, o nome do evento virava o título e a busca na Crossref trazia um artigo qualquer com esse título.
- Busca do DOI pelo título na Crossref mais rigorosa: o resultado só é aceito se algum sobrenome dos autores aparece no PDF e se o ano não difere mais de 2 anos do lido no arquivo.

### Baremas
- Novo modelo pronto: **PPGRGV/UFSC – Seleção de Mestrado (Curriculum vitae)**, com os 17 itens da tabela do programa (itens “(ano)” contam por ano de atividade; o item 17 vale no máximo 1 ponto).
- **Nota final entre candidatos**, configurável no barema: escala proporcional em que a maior pontuação recebe a nota máxima e a menor, a mínima (no PPGRGV, 10 e 7). Aparece na classificação, na planilha e na ata da Banca avaliadora.
- **Cadastro de baremas** (Ferramentas): ferramenta própria, separada do Simulador, para criar e editar tabelas de pontuação de qualquer tipo (progressão, PQ, concursos, seleções, editais):
  - lista de modelos prontos e "Meus baremas", com novo, importar, duplicar, exportar JSON, PDF da tabela, excluir e restaurar o modelo original;
  - regras gerais (meta, período padrão, só com comprovante), grupos opcionais com teto, "vale só o maior", "qualquer ano" e "anteriores ao período", e documentos anexados;
  - os itens aparecem na ordem do código, como na tabela do edital (1, 2, 3… 10; 2.3.1 antes de 2.3.10), numa lista única quando o barema não tem grupos; o PDF da tabela segue a mesma ordem. Quando um registro atende a mais de um item da mesma categoria, vale a **prioridade**, agora um campo do item (“1º de 8”…), exibida na lista;
  - o painel de edição do item abre sempre visível, mesmo com a lista rolada até o fim;
  - no filtro por tipo, além de digitar, é possível clicar em várias subcategorias (as padrão e as do seu currículo, com a contagem de registros);
  - um item pode buscar registros em **mais de uma categoria** do currículo (ex.: Patentes e Registros + Inovação), marcando as categorias com um clique; os filtros, as subcategorias clicáveis, a prévia e o teto valem para todas juntas, e a lista de itens e o PDF da tabela mostram as categorias do item (“Patentes e Registros + Inovação”);
  - cada item é editado num painel guiado: identificação (código, descrição, grupo), quais registros contam (categoria; todos ou filtros por tipo, texto, Qualis, carga horária mínima e número de autores) e quanto vale (pontos por registro, ano, semestre, hora ou hora semanal; teto; máximo por obra);
  - prévia ao vivo: quantos registros do seu currículo entrariam no item, com exemplos.
  - filtros por **métricas da revista** nos itens de artigos, além do Qualis: fator de impacto (JCR), percentil e CiteScore (Scopus) e SJR, com mínimo (≥) e “abaixo de” (<) para montar faixas (ex.: FI de 1 a abaixo de 2). O item pode exigir o Qualis **e** as métricas, ou aceitar o Qualis **ou** as métricas (ex.: “F.I. > 2,0 ou Qualis A1”). Artigo sem o valor da métrica não entra no item. No Simulador e na prévia, valem as métricas já consultadas do seu currículo.
- **Simulador de Pontuação** mais simples: escolhe o barema, o período e a meta e mostra o resultado; "📐 Editar este barema" abre o cadastro.

### Concursos e bancas avaliadoras (Ferramentas)
- **Exportar currículo para inscrição:** gera um pacote .zip com os registros e todos os comprovantes, com o nome do candidato, para enviar na inscrição de um concurso ou processo seletivo. Opcionalmente (ativado por padrão) inclui o **PDF do currículo com os comprovantes** (`curriculo.pdf`), no design escolhido por último em Gerar comprovantes; na Banca avaliadora, a aba Candidatos tem o botão **📄 Abrir** para ler esse PDF.
- **Banca avaliadora de currículos:**
  - cadastro da instituição (nome, sigla, unidade, departamento, cidade) e dos membros (nome, documento como SIAPE ou portaria, e função);
  - processos (concurso, seleção, edital) com barema, período, opção de pontuar só itens com comprovante, data, hora e local da sessão, portaria de designação e os membros da banca;
  - importação de um ou vários pacotes de uma vez; cada currículo é pontuado pelo barema escolhido (os mesmos do Simulador de Pontuação);
  - organizada em abas na ordem do trabalho: Instituição e banca → Dados do processo → Candidatos (com área para arrastar e soltar os pacotes .zip) → Classificação → Documentação da banca (conferência do que falta, observações, prévia e gravação da ata e planilha);
  - **Itens de nota** por processo (ex.: Histórico escolar 10%, Curriculum vitae 50%, Carta de intenções 30%, Cartas de referência 10%, com modelo pronto): o currículo entra com a nota do barema; nos demais itens, cada avaliador lança a sua nota (ou a banca lança uma nota única), com média simples entre avaliadores e nota final pela média ponderada dos pesos. A classificação mostra as notas e a classificação final e a pontuação do currículo; a ata traz os dois quadros e o anexo com as notas de cada avaliador; a planilha ganha as abas "Classificação final" e "Notas por avaliador";
  - **revisão da nota de cada comprovante** pela banca (“✏️ editar nota”, com justificativa): o valor revisado substitui o do barema naquele item, antes dos tetos, e aparece na conferência (riscado o valor do barema), na lista de candidatos, na planilha (pontos do barema × revisão × justificativa) e na ata;
  - na pontuação do currículo (tela, ata e planilha), as colunas por grupo só aparecem quando o barema é organizado em grupos; sem grupos, ficam a nota, o total e o ajuste;
  - classificação automática (empates dividem a posição), ajuste de pontos pela banca com justificativa, candidato ausente ou desclassificado, e detalhes de cada candidato com os itens pontuados e o comprovante de cada um;
  - **ata de avaliação em PDF**, com a data por extenso, a composição da banca, o quadro de pontuação e classificação, as observações, o encerramento, o local e a data e as assinaturas de cada membro, mais um anexo opcional com a pontuação detalhada de cada candidato;
  - planilha do Excel com a classificação e todos os itens pontuados.
  - **fluxo de avaliação reorganizado**: Instituição e banca → Processo → Candidatos → Itens de nota → **Detalhamento das notas** → Classificação → Documentação:
    - **Candidatos** mostra só a lista (nome, registros, comprovantes, artigos, pontuação e situação) com **🔍 Detalhar currículo**, que abre uma janela com todos os registros do candidato separados pelos itens do barema (e os não pontuados, com o motivo: fora do período, sem comprovante, categoria fora do barema…), busca, filtros (pontuados, não pontuados, revisados, sem comprovante), comprovantes, revisão da nota de cada registro e os dados do candidato (ausente, nome, observação);
    - nos **artigos**, a janela mostra as métricas da revista: Qualis (declarado pelo candidato, da tabela oficial da CAPES importada, ou definido pela banca), percentil e CiteScore (Scopus) e SJR, consultados com a chave da Elsevier pelo botão “Buscar CiteScore / percentil” (o resultado fica guardado e serve a todos os candidatos), e o **fator de impacto (JCR)**, digitado pela banca; o botão “FI de referência (OpenAlex)” traz a média de citações em 2 anos de cada revista (mesma conta do FI do JCR, sobre a base aberta da OpenAlex), que pode ser usada quando o FI não for informado. 🔎 em cada artigo busca a revista no JCR, no SCImago e no Sucupira. O Qualis e o FI definidos valem para a revista em todos os candidatos e processos;
    - **Detalhamento das notas** (nova aba): uma linha por candidato e uma coluna por item do barema (ou por grupo), com subtotal, ajuste da banca, total e nota do CV; clicar no nome expande todos os registros que compõem a nota, clicar numa célula mostra só os daquele item, e cada registro pode ter a nota editada;
    - **Classificação** passa a mostrar só a classificação final.
  - no processo, escolha do Qualis usado nos artigos: o da tabela oficial da CAPES (padrão; sem ela, o declarado) ou o declarado pelo candidato.

### Gerar comprovantes em PDF
- Seis designs para o PDF, com miniaturas reais (feitas com os seus dados) para escolher e prévia em tamanho grande de capa, sumário e abertura de seção:
  - **Moderno** (o de sempre): degradê, cartões arredondados e ícones;
  - **Clean**: muito branco, tipografia leve e um único tom de destaque;
  - **Acadêmico**: serifa clássica, capa de tese com moldura, filetes duplos e seções em algarismos romanos;
  - **Executivo**: capa azul-marinho com dourado e faixas escuras;
  - **Editorial**: tipografia enorme, preto e coral, foto em preto e branco;
  - **Ofício**: preto e branco, com tabelas e cara de documento oficial (econômico para imprimir).
- O design escolhido fica salvo junto com a última configuração e nos modelos.
- Sumário: "1 seção" no singular.

### Privacidade
- Dados sensíveis ficam ocultos na tela por padrão (útil em apresentações e lives): CPF, RG, data de nascimento, SIAPE, e-mails, telefone e endereço na Ficha Cadastral; registros de identificação, documentos e endereço em Dados Gerais; e CPF, telefone, RG e datas de nascimento que apareçam nas descrições. O botão "👁 Mostrar dados sensíveis" revela; a cada abertura do app, tudo volta a ficar oculto.

## 1.4.0

### Cadastro de usuário
- Na primeira abertura, o app pede nome, e-mail, país, estado e cidade (obrigatório, uma vez só). No Brasil, a cidade é escolhida na lista de municípios do IBGE, com as coordenadas.
- A cada abertura, o cadastro é enviado ao servidor do projeto com a versão do app e o sistema, para saber quem usa o app e em qual versão. Nada do currículo nem dos comprovantes é enviado. Sem internet, o envio fica para a próxima abertura.
- Sobre › "Meu cadastro" para corrigir os dados; política de privacidade atualizada.

## 1.3.1

### Atualizações
- Tela de sucesso na primeira abertura depois de atualizar, com as novidades da versão (lidas do histórico embutido no app, funciona sem internet).
- Depois de atualizar, a janela do app volta para a frente (o instalador às vezes a reabria minimizada).
- Inclui disclaimer de propriedade intelectual, enfatizando que o software é um projeto independente, sem nenhum tipo de vínculo ao CNPq/Lattes.

## 1.3.0

### Formação
- Ano de início e ano de conclusão (vazio = em andamento); a tabela mostra o período (ex.: 2016–2020 ou 2022–Atual).
- Campo "Nível" dentro da subcategoria (ex.: Formação Acadêmica › Graduação, Mestrado, Doutorado), com sugestões conforme a subcategoria; o campo do curso/instituição passa a se chamar "Descrição".
- Os registros existentes recebem o nível automaticamente, pela subcategoria ou pela descrição; a importação do XML do Lattes preenche o ano de início e o nível.

### Interface
- Sobre: logo maior e sem fundo; os cartões de desenvolvimento, dados e tecnologia vêm logo abaixo do título, com links para olivoto.com.br e nepemufsc.com.

### Correções
- Quadro de comprovantes do formulário com fundo claro no tema escuro.
- Download manual da atualização em computadores ARM (ex.: Windows ARM): quando não há instalador próprio da arquitetura, oferece o x64.

## 1.2.0

### Atualizações
- O app avisa quando há versão nova (consulta a última release do GitHub ao abrir, no máximo duas vezes por dia) e mostra as novidades.
- Atualização automática no Windows, no macOS e no Linux (AppImage): baixa, confere a assinatura digital, instala e reinicia. No Linux por .deb/.rpm, oferece o download do instalador certo.
- Em Sobre: "Verificar atualizações" e a opção de desligar a verificação ao abrir; no popup, "Pular esta versão".

### Distribuição
- Instaladores do Windows preparados para a assinatura de código da SignPath Foundation.
- Os builds geram as assinaturas do atualizador e o `latest.json`; o workflow recusa uma tag que não bate com a versão do app.
- README em inglês (`README.en.md`) e política de privacidade com a verificação de atualizações.

## 1.1.0

### Segurança
- Dependências atualizadas para corrigir vulnerabilidades conhecidas: `zip` 9.8 (extração de .zip de backup), `quick-xml` 0.41 (leitura do XML do Lattes), `calamine` 0.38 (planilhas), `rusqlite` 0.43 com SQLite embutido corrigido, `cookie` e `url`.

### Distribuição
- Política de assinatura de código e de privacidade no README, exigidas pela SignPath Foundation.

### Distribuição
- Licença MIT.
- Cada release traz `SHA256SUMS.txt` e um atestado de origem do GitHub (`gh attestation verify`) para os instaladores dos três sistemas.

### Funcionalidade
- Pacote do interstício (Simulador de Pontuação): exporta a planilha de pontuação e abre o gerador de comprovantes já restrito aos registros que pontuam no período, com o título do barema e o período na capa. Projetos e atividades que começaram antes do interstício e terminam dentro dele também entram, como na pontuação.
- Qualis oficial da CAPES (Ferramentas › Produções): lê a planilha do Qualis exportada da Plataforma Sucupira (.xlsx, .xls, .ods ou .csv, com detecção automática das colunas e da área de avaliação), compara com os artigos pelo ISSN ou, sem ISSN, pelo nome da revista, e grava os estratos depois de uma prévia com seleção item a item.
- Produção com discentes (Ferramentas › Produções): mostra quais produções têm orientados como coautores, por ano e nível, com comparação aproximada de nomes (nome completo, nome de citação, iniciais), aviso para casos duvidosos ou fora do período da orientação, confirmação ou descarte de cada ligação (fica salvo) e exportação para Excel.

### Dados
- Campo ISSN nas produções, preenchido pela planilha do Qualis ou buscado na OpenAlex a partir do DOI (também pela sincronização de métricas da OpenAlex).
- Autores das produções: a importação do XML do Lattes passa a guardá-los, e o botão "Atualizar autores pelo XML" completa as produções já cadastradas.
- O banco é atualizado sozinho na primeira abertura (colunas novas em Produções e Orientações), com uma cópia de segurança em `backups/` antes da mudança.

### Identificação de comprovantes (PDF e imagem)
- O papel descrito no documento (ouvinte, apresentação de trabalho, palestra, organização, avaliação, banca de TCC/mestrado/doutorado/qualificação, coorientação) escolhe o tipo dentro da categoria e aparece entre as informações encontradas.
- Comprovante com DOI é ligado direto à produção de mesmo DOI ("mesmo DOI"), e a busca por registros parecidos olha as três categorias mais prováveis.
- Aviso quando o documento não cita o seu nome (do Perfil), no cadastro e na importação em lote.
- O ano sugerido passa a ser o da atividade ("realizado em", "no período de", "defendida no dia"), não o da emissão do certificado.
- OCR em qualquer PDF digitalizado: a página é renderizada com o pdf.js antes do reconhecimento, então funcionam também os scanners que gravam a imagem em CCITT, JBIG2 ou PNG (antes só JPEG). Se a 1ª página traz pouco texto, a 2ª também é lida.
- Pistas pelo emissor: certificados da Even3, Doity e Sympla apontam para Eventos; Sigaa (turmas) para Disciplinas; Sigpex para Projetos.

### Cadastro
- Orientações com situação (em andamento / concluída) e papel (orientação / coorientação): lidos do XML do Lattes na importação, editáveis no formulário e indicados na tabela. As já cadastradas recebem a situação pela pasta (orientações em andamento ou concluídas).
- Aviso, ainda no formulário, quando já existe um registro com título muito parecido na mesma categoria (ano igual ou vizinho).
- Produções: ao escolher a revista, o ISSN já usado com ela é preenchido (e vice-versa).

### Ferramentas
- Diagnóstico da classificação (Ferramentas › Comprovantes): cada comprovante vinculado é classificado por um modelo treinado com os demais, mostrando o acerto de categoria e tipo, o acerto por categoria, as confusões mais comuns e os comprovantes classificados errado (com atalho para abrir).


### Funcionalidade
- Painel de pendências (Ferramentas › Sincronização): lista os registros sem comprovante, com arquivo ausente no disco, artigos sem DOI ou Qualis e registros sem ano ou título, com atalho para abrir o registro ou a ferramenta que resolve. A tela inicial mostra quantos registros têm pendência.

### Correções
- Linux e macOS: vincular um arquivo pelo caminho absoluto e aplicar a Vassoura de Comprovantes voltaram a funcionar (antes, o caminho era tratado como relativo e a subpasta era criada com `\` no nome).

### Distribuição
- CI com formatação (rustfmt) e lint (clippy) obrigatórios e versão do Rust fixa.
- Actions do GitHub fixadas por hash de commit e atualizadas pelo Dependabot; `tauri-action` 1.0.0, `checkout` 7 e `upload-artifact` 7.

## 1.0.0

Primeira versão pública.

### Segurança
- Abrir arquivo, mostrar na pasta, abrir pasta, excluir anexo e renomear em lote não aceitam mais caminhos fora da pasta do currículo (`..` ou unidade/caminho absoluto).
- Política de segurança de conteúdo (CSP) ativada na janela do app.
- "Mostrar na pasta" e "Abrir" aceitam caminho absoluto dentro da pasta do currículo e, fora dela, apenas os arquivos que o próprio app acabou de gravar (relatório em PDF, planilha, painel e backup).

### Desempenho
- Comandos que usam o banco ou percorrem arquivos (importações, conferência e renomeação de arquivos, duplicados, exportação, backup) rodam fora da thread da interface, e a janela não congela mais.
- Cache dos registros usados pelos indicadores, pelo relatório e pelas ferramentas.
- Índices por ano e tipo em todas as categorias.

### Funcionalidade
- Foto de perfil (PNG ou JPG) em Dados Gerais, com opção de incluí-la na capa do relatório de comprovantes, enquadrada em 3 × 4.
- Gerador de comprovantes mais largo, com subcategorias aninhadas (recolhidas por padrão) e ordem das seções e subcategorias definida arrastando; a ordem fica salva e vale para o PDF.
- Opção "Gerar QR codes dos links" no relatório: seção no fim do PDF com uma grade de QR codes (3 a 6 colunas) por seção, só para itens com DOI ou endereço http(s); cada cartão também é clicável.
- Ferramenta "Extrair DOI dos artigos": varre as produções sem DOI, lê o DOI declarado dentro do PDF anexado e, para as restantes, procura pelo título na Crossref. Prévia com conferência item a item antes de gravar.
- Filtro "Com DOI/URL · Sem DOI/URL" na barra da tabela, em todas as categorias, independente do filtro de comprovante — dá para combinar "sem comprovante + com DOI/URL".
- Campo opcional "URL" em todas as categorias, inclusive as personalizadas (vazio por padrão). Aceita só http(s); sem esquema, completa com https:// e um DOI solto vira link do doi.org. Na tabela, o botão 🔗 abre o link, e o QR code do relatório usa essa URL antes do DOI.
- A busca ignora acentos e maiúsculas: "formacao" encontra "FORMAÇÃO".
- Migrações de esquema versionadas. Antes de atualizar o banco, o app guarda uma cópia em `backups/`.

### Aparência
- Cores de texto secundário, de status e de destaque ajustadas para contraste mínimo de 4,5:1 (WCAG AA) nos temas claros e escuros.

### Distribuição
- Corrigido o empacotamento no macOS (binário universal).
- CI com testes em Windows, macOS e Linux e auditoria de dependências.
