# Histórico de versões

## Não lançado

### Produção artística e cultural
- Novos tipos em Produções: **Artes cênicas**, **Artes visuais**, **Música** e **Outra produção artística/cultural**, com os campos do Lattes: natureza, atividade dos autores (função), tipo de evento, estreia, temporada, local, cidade, duração, premiação e obra de referência.
- **Exportar para o Lattes (XML)** inclui a produção artística. Datas, duração e naturezas fora do formato do Lattes ficam de fora ou saem como "Outra", com aviso. O arquivo segue o esquema do CNPq de 2022; falta confirmar no Importar da Plataforma Lattes, por isso importe primeiro um item só.
- **Trabalhos técnicos** também são exportados, com a natureza "Outra" (ajuste no Lattes depois de importar) e a instituição do registro como financiadora.
- A importação do XML do Lattes traz esses campos e separa os quatro tipos. Registros antigos em "Produção artística/cultural" continuam como estão e são exportados como "Outra"; troque o tipo para completar os campos.

## 1.5.0

### Cadastro de usuário
- Novos campos **Categoria** (graduação, mestrado, doutorado, pós-doc, professor do ensino superior ou da educação básica/técnica, pesquisador, técnico/servidor ou outra, com descrição) e **Instituição**. A instituição é escolhida numa lista de 4.364 instituições de ensino e pesquisa do Brasil (Censo da Educação Superior 2023/INEP + ROR), com busca por nome, sigla ou outros nomes (ex.: “Embrapa Clima Temperado”), priorizando o estado escolhido; quem não acha a sua pode digitar o nome. Fora do Brasil, vale o nome digitado.
- Quem já tinha cadastro vê a tela uma vez, ao abrir, para completar os dois campos.
- Sobre › Usuários mostra os totais por categoria e as instituições com 3 ou mais usuários.
- A lista é gerada por `scripts/gerar_instituicoes.py`. **Antes de publicar**, rode o `supabase/schema.sql` atualizado no Supabase (versões antigas do app continuam funcionando com ele).

### Ferramentas
- Busca no topo da tela de Ferramentas: filtra por nome, descrição e seção enquanto você digita (sem diferenciar acentos, várias palavras), realça os termos encontrados e mostra quantas ferramentas correspondem; Enter abre a primeira e Esc limpa.
- Banca avaliadora › Detalhar currículo: cada artigo mostra o DOI abaixo da revista (artigo / revista / DOI), clicável para abrir o artigo.

### XML do Lattes
- Nova ferramenta **📤 Exportar para o Lattes (XML)**, em Ferramentas › Sincronização. Ela gera o arquivo para o **Importar** do Currículo Lattes com o que você cadastrou no app. Dá para exportar:
  - só o que ainda não está no Lattes (comparado com o XML atual do currículo);
  - os registros criados ou alterados desde uma data;
  - tudo.

  Também dá para limitar o período (ano) e as categorias: produções, softwares, orientações, bancas e eventos. Antes de gerar, a lista mostra para onde cada item vai no Importar, e você escolhe item a item.
- O arquivo segue a definição oficial do formato do Lattes (DTD), com os itens numerados depois dos que já estão no currículo. Você entra como autor (com o seu ID Lattes), participante da banca ou participante do evento. Ao final, a tela traz o passo a passo do Importar.
- Ficam de fora do arquivo os tipos que o Importar do Lattes não recebe: formação, atuação, projetos, prêmios e patentes.
- Na **Checagem Cruzada**, o botão **📤 Exportar “só no banco” para XML** gera direto o arquivo do Importar com os registros que estão no app e não no Lattes. Na aba “Só no Banco”, ele respeita a categoria e a busca escolhidas. Formação, atuação e projetos ficam de fora, porque o Importar não os aceita.
- A importação aceita também o **.zip** baixado da Plataforma Lattes, sem precisar descompactar: o app lê o XML que está dentro. Vale também nas outras telas que leem o XML (comparação de versões, conferência banco × XML, perfil e bibliometria).
- **Vínculos profissionais**: a importação traz cada vínculo (emprego, bolsa, estágio) como um registro de Atuação, com cargo, período e tipo, mesmo quando há vários na mesma instituição. Antes eles não eram importados (#23).
- Correção: graduação e mestrado (ou doutorado) com o mesmo curso e a mesma instituição não são mais tratados como repetidos. O mesmo vale para cargos iguais em anos diferentes e para participações no mesmo evento com outro trabalho ou em outro ano (#28, #23).
- Correção: os **idiomas** são importados com o nome ("Inglês — Leitura: Bem…"). Os que já estavam sem nome são completados ao importar o XML de novo (#23).
- Correção: os **eventos** trazem o nome do evento, seguido do trabalho apresentado ("Congresso X — Título do trabalho"), e não só o título do trabalho. Eventos já importados não mudam (#23).
- Correção: na Checagem Cruzada, o botão ficava em "Importando…" depois de terminar, e alguns itens "só no XML" nunca entravam por se parecerem com outro registro (#22).

### Formação
- O grau (Graduação, Mestrado, Doutorado…) agora é a própria **Subcategoria**, como na importação do XML, e o Nível é preenchido sozinho. "Formação Acadêmica" não aparece mais em cadastros novos; os registros que já a usam continuam como estão, com o campo Nível, e podem ser trocados para o grau na edição (#27).

### Arquivos
- **✂️ Páginas**: no formulário do registro, cada PDF anexado pode virar um comprovante só com as páginas que importam: a primeira e a última (sugestão inicial), só a primeira ou outras ("1, 3-5"), com miniaturas para conferir. O arquivo original não é alterado, e os dados continuam sendo lidos do PDF inteiro ao anexar (#25). A opção "Manter o nome do arquivo original" evita que o comprovante seja renomeado ao salvar.
- **Rótulo dos comprovantes**: o rótulo digitado em um anexo novo (ex.: "2023-1") era descartado ao salvar o registro; agora é gravado.
- Nova opção em Configurações › Pasta de dados: **Manter o nome original do arquivo ao anexar** (#26).
- Linux: "Mostrar na pasta" seleciona o arquivo no gerenciador do sistema (Dolphin, Nautilus, Nemo…). A abertura de arquivos, pastas e links não herda mais as bibliotecas do AppImage. Os textos não citam mais o Windows Explorer (#21).

### Concursos e bancas
- **Código da inscrição**: o pacote de inscrição sai selado (hash SHA-256 de cada arquivo: banco, comprovantes, PDF do currículo e alocação no barema). Ao gerar, o candidato recebe o código (ex.: `A1B2-C3D4-E5F6`, com botão Copiar) para informar no formulário de inscrição; o último código fica guardado na tela.
- Banca: ao importar, cada pacote é conferido com o selo. A aba Candidatos mostra ✅ íntegro / ⚠️ alterado (com os arquivos mexidos) / sem código (pacote de versão anterior). Há um campo para o **código informado na inscrição**, que acusa quando o pacote recebido não é o gerado. A ata ganha o quadro “Conferência dos pacotes de inscrição” e a lista de conferência avisa sobre pacotes com problema.
- **Código do barema**: impressão digital do barema (só o que muda a pontuação; o nome não conta). Aparece na aba Processo (para divulgar no edital com o .json), no .json exportado e na tela de inscrição do candidato. A alocação feita pelo candidato passa a valer quando o código bate, mesmo com outro id. Quando o barema difere, a banca vê um aviso (barema alterado depois da inscrição ou outro barema) em vez de a alocação ser descartada sem aviso.
- Nova aba **📚 Processos** na Banca avaliadora: todos os processos com barema (e código), período, data da sessão, inscritos, ausentes, revisados, data de criação e situação (sem candidatos / em avaliação / pronto para a ata), com busca e as ações Abrir, Editar, Duplicar (sem os candidatos) e Excluir.
- Correção: o barema importado de um .json na inscrição era salvo sem identificador (todos no mesmo lugar, substituindo o anterior).

### Classificação automática de comprovantes
- Reconhece atas, formulários e declarações de defesa também em inglês ("Thesis Defense Form", "examination board", "committee"). O seu papel no documento decide a categoria, com prioridade sobre o que o app aprendeu:
  - **membro** → Bancas;
  - **presidente ou orientador** → Orientações, com Bancas como segunda opção. Isso inclui as declarações da UFSC "sob a presidência e orientação do(a) primeiro(a)";
  - **aluno** → Formação.
- O tipo da banca usa primeiro o nível declarado ("Level/Nível: Doutorado"), porque os membros costumam ter "Doutorado" como titulação mesmo em bancas de mestrado. Também reconhece "thesis", "dissertation" e "qualifying exam".
- "Parece ser o comprovante de um registro já cadastrado" ficou mais criterioso:
  - o seu nome e palavras como "programa", "projeto" e "universidade" não contam mais;
  - títulos curtos (até 4 palavras) só batem se aparecerem inteiros e em sequência, e sem chegar a 100%;
  - a busca fica nas categorias plausíveis.
- Bancas e defesas: o **candidato** e o **título** do trabalho agora são preenchidos a partir de declarações, atas, atestados e formulários. Isso vale para títulos entre aspas, em CAIXA ALTA (com nomes científicos), em texto corrido ou abaixo do rótulo "Título". Nos comprovantes de banca com texto, o candidato passou a sair certo em 60 de 67 (antes, 10) e o título em 58 de 67 (antes, 5).
- Banca de defesa de doutorado não é mais sugerida como "Qualificação de doutorado". A qualificação ganhou nível próprio (de mestrado ou de doutorado), e "Qualificação ao Mestrado" vale mais que a lista "bancas de Mestrado, Doutorado…". Atas de TCC ("sessão pública de apresentação do TCC") são reconhecidas como banca, mesmo quando citam a coorientação de outro membro. O tipo certo passou de 25 para 65 dos 67 comprovantes.

### Preview de comprovantes
- O 👁️ Preview comprovantes agora permite escolher o **layout** do PDF entre os 6 designs do gerador (Moderno, Clean, Acadêmico, Executivo, Editorial e Ofício). A escolha fica na janela de abertura e também na barra do visualizador, onde trocar o layout remonta o PDF na hora. O último layout usado fica guardado.

### Sobre › Usuários
- Nova aba **👥 Usuários** em Sobre. Mostra:
  - cartões com o total de usuários, os ativos em 30 dias, 7 dias e hoje, os novos do dia, as aberturas do app e quantos estados, países e cidades o app já alcançou;
  - mapa interativo do Brasil em escala contínua de cores, logarítmica, com o ranking dos estados nas mesmas cores ao lado. No tema claro, as cores vão de verde-claro a azul-escuro; no escuro, de roxo a amarelo;
  - gráficos de novos usuários por mês e de usuários ativos por dia;
  - distribuição por país, versão do app e sistema.
- Bolhas das cidades com 2 ou mais usuários sobre o mapa, posicionadas na coordenada do município (IBGE) e com tamanho proporcional ao número de usuários. Cidades com só 1 usuário não aparecem como ponto, mas entram no total do estado. Há uma caixa para ligar e desligar as bolhas.
- A aba usa toda a largura da tela, com mapa, ranking e gráficos lado a lado.
- Só aparecem totais anônimos, sem nome, e-mail ou cidade de ninguém. Estados e países com menos de 3 usuários aparecem como "1–2".
- Os dados ficam guardados por 10 minutos. Sem conexão, a aba mostra os últimos números baixados.
- Servidor: tabela `uso_diario` (uma linha por instalação por dia de uso) e função `estatisticas_publicas()` em `supabase/schema.sql`. É preciso rodar o arquivo de novo no SQL Editor do Supabase.

### Tabelas
- A coluna das caixas de seleção fica fixa à esquerda ao rolar a tabela para os lados.

### Link como comprovante
- Registro sem arquivo, mas com link (campo URL, ou DOI/endereço no identificador), conta como **com comprovante** em todo o app: coluna Comprovante da tabela (selo “🔗 Link”, que abre no navegador), filtro Com/Sem comprovante, cobertura de comprovantes na tela inicial e na barra lateral, gráficos, Painel de pendências, baremas com “só itens com comprovante”, banca avaliadora e PDF de comprovantes (o item aparece com o selo “link”, clicável, em vez de “sem comprovante”).

### Correções
- Editar registro › "+ Selecionar Arquivos…" falhava com "p.split is not a function". Arrastar o arquivo para a área sempre funcionou.
- Exportar currículo para inscrição (e os demais PDFs de comprovantes) falhava com “Maximum call stack size exceeded”.

### Formatar currículo (RTF do Lattes) — nova ferramenta
- Em Ferramentas › Utilitários: escolha o RTF gerado pela Plataforma Lattes (“Gerar RTF”, ou o mesmo arquivo regravado no Word) e gere o currículo em PDF num dos seis designs do Lattes Manager (Moderno, Clean, Acadêmico, Executivo, Editorial, Ofício), com capa, sumário clicável e numeração dos itens. Nada é importado para o banco: serve para o seu currículo ou o de outra pessoa.
- As seções e os grupos vêm do próprio arquivo (títulos deduzidos pelo tamanho e negrito da fonte), então a ferramenta se adapta ao que cada currículo tiver: formação, atuação profissional (agrupada por instituição), projetos, produção bibliográfica e técnica por tipo, patentes, orientações (concluídas/em andamento), eventos, bancas etc. Nas referências, título, autores e veículo são separados.
- Dá para marcar as seções que entram; dados pessoais (endereço, telefones, documentos) e os totais de produção começam desmarcados, e na capa entram só Lattes ID, ORCID e nome em citações. Opção para incluir as descrições longas de projetos.
- **Salvar em Word (.docx)**: o mesmo currículo como documento editável (Word ou LibreOffice), com a fonte e a cor de destaque do design escolhido, capa, sumário automático (o Word pergunta se atualiza os campos ao abrir), seções e grupos como títulos, itens numerados como no PDF e rodapé com o número da página.
- Totais de produção: cada linha da tabela do Lattes (“Artigos completos publicados em periódico……… 112”) vira um item (“Artigos completos publicados em periódico: 112”), agrupado em Produção bibliográfica, técnica, Orientações e Eventos.
- O gerador de PDF ganhou um modo “currículo”: sem selos de comprovante, com textos de capa e sumário de currículo e mais linhas por item.

### Leitura de PDFs no cadastro de produções
- **Certificados** (de apresentação de trabalho, pôster, palestra…) são reconhecidos: o título do trabalho, os autores, o evento, a modalidade (pôster/oral) e o ano do evento são lidos do texto do certificado, o tipo sugerido passa a ser “Trabalhos/palestras” (ou “Cursos”, para curso ministrado) e a Crossref não é consultada. Antes, o nome do evento virava o título e a busca na Crossref trazia um artigo qualquer com esse título.
- **PDF sem DOI** (artigo de revista que não está na Crossref): título, revista, autores, ISSN e volume/número são inferidos pelo texto da 1ª página — o título é a linha com cara de título (de preferência em maiúsculas, antes do resumo, sem afiliações), a revista vem da citação sugerida ou do nome com “Journal/Revista/Annals…” que mais se repete, e os autores, das linhas logo abaixo do título, sem os números das afiliações. O título inferido também é usado para procurar o DOI na Crossref. O ISSN preenche o campo do formulário e permite sugerir o Qualis pela tabela oficial da CAPES.
- **Campo Autores** nas produções (“Nome; Nome; …”, na ordem da publicação): preenchido ao anexar o PDF (Crossref, certificado ou texto da 1ª página) e editável. Fica no mesmo formato dos autores importados do XML do Lattes — quando os nomes não mudam, a forma de citação e o ID Lattes vindos do XML são mantidos —, então a Bibliometria, a Produção com discentes e o filtro “máximo de autores” dos baremas passam a enxergar também os autores digitados ou extraídos.
- **👥 Extrair autores** (ações em lote da tabela de Produções): para as produções selecionadas com comprovante ou DOI, lê os autores (Crossref pelo DOI, opcional; texto do certificado; ou as linhas abaixo do título no PDF, usando o título do registro) e mostra tudo para revisão — com a fonte de cada lista, os autores atuais e o texto editável. Já vêm marcadas as produções sem autores; as que já tinham ficam desmarcadas. Grava só o que você confirmar.
- Leitura de autores no PDF bem mais robusta (testada em 210 comprovantes de resumos e artigos): o título é localizado palavra a palavra, sem depender das quebras de linha, e os autores são lidos até o resumo ou a primeira afiliação. Passa a reconhecer: títulos em várias linhas (com linha em branco no meio ou última linha curta, “…HÁBITO DE / CRESCIMENTO DETERMINADO¹”), números de afiliação soltos em outra linha, autores sem vírgulas (“Daniel Hada Júnior¹ Carlos Assoni²”), formato ABNT (“CECCONELLO, Maicon Ismael¹” → “Maicon Ismael Cecconello”), nomes em maiúsculas (convertidos para “Nome Sobrenome”, com “da/de/dos” minúsculos) e certificados com “CERTIFICADO / DE APRESENTAÇÃO” em duas linhas ou “confere o presente certificado”. Não aceita mais como autor nomes de revistas, instituições, editores ou iniciais soltas; PDFs com fonte sem mapeamento de caracteres (texto ilegível) são avisados em vez de gerar nomes errados.
- **Tipo pelo formato**, quando a Crossref não informa: em periódico (ou com 5 páginas ou mais e estrutura de artigo), “Artigos completos”; 2 a 4 páginas, “Resumos expandidos”; 1 página, “Resumos simples”. O painel diz de onde veio a sugestão.
- Busca do DOI pelo título na Crossref mais rigorosa: o resultado só é aceito se algum sobrenome dos autores aparece no PDF e se o ano não difere mais de 2 anos do lido no arquivo.

### Baremas
- Novo modelo pronto: **PPGRGV/UFSC – Seleção de Mestrado (Curriculum vitae)**, com os 17 itens da tabela do programa (itens “(ano)” contam por ano de atividade; o item 17 vale no máximo 1 ponto).
- Novo modelo pronto: **PPGRGV/UFSC – Seleção de Doutorado (Anexo 6)**, com os grupos de Produção Científica, Formação na Graduação, Formação Complementar e Experiência Profissional.
- Numeração automática dos itens dentro de cada grupo (`1.1`, `1.2`, …) em todos os baremas (editor, PDF e planilha Excel), opção **✏️ Renomear barema**, importação `.json` dinâmica (aceitando diferentes formatos/aliases) e cabeçalho/lista lateral fixos no Cadastro de baremas (rolando apenas o conteúdo).
- Baremas sem grupos passam a pontuar e exibir seus itens unificados na ordem numérica do edital, sem dividir pelas classes do Lattes.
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
- **Exportar currículo para inscrição (vínculo orientado ao barema):** o candidato escolhe ou importa (`.json`) o barema do edital, agrupa/filtra seu currículo (com seleção individual, por grupo e em lote) e arrasta os registros/comprovantes diretamente para os itens colapsáveis do barema (com atalho **⚡ Sugerir alocação** e alerta visual de comprovante ausente, sem exibir pontuação ao candidato). O pacote `.zip` continua levando todo o banco, os comprovantes e o PDF opcional, acrescido do manifesto `inscricao_barema.json`.
- **Banca avaliadora de currículos:**
  - **aba 📈 Gráficos**: 4 gráficos comparativos em SVG com tooltips e filtros por candidato — **Radar** por tópico do barema (ou por etapa), **Composição da pontuação**, **Notas por etapa / Ranking** e **Perfil Qualis das produções**;
  - **revisão direta a partir dos vínculos do candidato**: pacotes com `inscricao_barema.json` já chegam enquadrados nos itens indicados pelo candidato (pacotes antigos continuam usando o enquadramento automático), e a janela *Detalhar currículo* traz as ações **✕ Glosar (0 pts)** e **Enquadramento no barema** (mover registro para outro item), além do botão **📤 Exportar .json** na aba Processo e do modelo **🎓 Modelo PPGRGV Doutorado** em *Itens de nota*;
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
    - com um comprovante aberto ao lado, a janela "Detalhar currículo" encolhe para a largura que sobra (em vez de ficar escondida por baixo do PDF); Esc fecha só o comprovante.
  - botão **✏️ Renomear** ao lado do seletor de processos (Enter salva, Esc cancela).
  - **revisão do currículo de cada candidato** (aba Candidatos e janela Detalhar currículo): Pendente / ✓ Revisado (com a data) / Ausente. A ata não é emitida (nem a prévia) enquanto algum candidato presente estiver com o currículo pendente; a conferência da Documentação mostra quem falta.
  - o código do item do barema aparece uma vez só, mesmo quando o rótulo já começa com ele (“1. Trabalhos completos…”), no índice da janela Detalhar currículo e nas colunas do Detalhamento das notas.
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
