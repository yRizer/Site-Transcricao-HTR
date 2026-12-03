const fs = require('fs');
const path = require('path');

// Caminho do DB
const dbPath = path.join(__dirname, 'db.json');

// Caminhos do projeto HTR (relativos ao backend). HTR_PROJECT_DIR permite apontar para outro lugar.
const trainingProjectDir = process.env.HTR_PROJECT_DIR || path.join(__dirname, '../../Transcrição HTR');
const targetImagesDir = path.join(trainingProjectDir, 'data/datasets/transcription/ahp/images');
const targetLabelsFile = path.join(trainingProjectDir, 'data/datasets/transcription/ahp/labels.csv');
const sourceImagesRoot = path.join(trainingProjectDir, 'data/pipeline/output');

// Lê um labels.csv existente (file_name,text) respeitando campos entre aspas.
function readLabelsCsv(file) {
  const labels = new Map();
  if (!fs.existsSync(file)) return labels;
  const content = fs.readFileSync(file, 'utf8');
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (inQuotes) {
      if (c === '"' && content[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && content[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  for (const r of rows.slice(1)) {
    if (r.length >= 2 && r[0]) labels.set(r[0], r.slice(1).join(','));
  }
  return labels;
}

console.log('--- Iniciando Exportação de Dados para Treino ---');
console.log(`Lendo DB de: ${dbPath}`);
console.log(`Buscando imagens originais em: ${sourceImagesRoot}`);
console.log(`Exportando imagens para: ${targetImagesDir}`);
console.log(`Exportando labels para: ${targetLabelsFile}\n`);

if (!fs.existsSync(dbPath)) {
  console.error(`ERRO: Arquivo db.json não encontrado em ${dbPath}`);
  process.exit(1);
}

// Carrega DB
let dbContent;
try {
  dbContent = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
} catch (err) {
  console.error(`ERRO ao ler db.json: ${err.message}`);
  process.exit(1);
}

const transcricoes = dbContent.transcricoes || {};
const extraidos = dbContent.extraidos || [];
const timestamps = dbContent.timestamps || {};

const validEntries = Object.entries(transcricoes).filter(
  ([_, val]) => val !== null && val !== undefined && val !== ''
);

if (validEntries.length === 0) {
  console.log('Nenhuma transcrição concluída encontrada no db.json para exportar.');
  process.exit(0);
}

const args = process.argv.slice(2);
let modeArg = null;
let dateArg = null;
args.forEach(arg => {
  if (arg.startsWith('--mode=')) modeArg = arg.split('=')[1];
  if (arg.startsWith('--date=')) dateArg = arg.split('=')[1];
});

if (modeArg) {
  processMode(modeArg, dateArg);
} else {
  const readline = require('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  console.log('\n--- Configuração de Extração ---');
  console.log('1) Extrair APENAS as novas transcrições (não exportadas antes)');
  console.log('2) Extrair TUDO (ignorar histórico de exportação)');
  console.log('3) Extrair a partir de uma DATA específica');

  rl.question('Escolha uma opção (1/2/3) [1]: ', (answer) => {
    const option = answer.trim() || '1';
    processMode(option, null, rl);
  });
}

function processMode(option, dateStr, rlInstance = null) {
  let filteredEntries = [];

  if (option === '1') {
    filteredEntries = validEntries.filter(([key]) => !extraidos.includes(key));
    console.log(`\nSelecionado: Apenas novas (${filteredEntries.length} itens)`);
    iniciarExtracao(filteredEntries, rlInstance);
  } else if (option === '2') {
    filteredEntries = validEntries;
    console.log(`\nSelecionado: Extrair Tudo (${filteredEntries.length} itens)`);
    iniciarExtracao(filteredEntries, rlInstance);
  } else if (option === '3') {
    if (!dateStr && rlInstance) {
      rlInstance.question('Digite a data de corte (Ex: 2024-01-01): ', (d) => processDate(d, rlInstance));
    } else {
      processDate(dateStr, rlInstance);
    }
  } else {
    console.error('Opção inválida.');
    process.exit(1);
  }
}

function processDate(dateStr, rlInstance) {
  const cutOff = new Date(dateStr).getTime();
  if (isNaN(cutOff)) {
    console.error('Data inválida. Abortando.');
    process.exit(1);
  }
  const filteredEntries = validEntries.filter(([key]) => {
    const ts = timestamps[key] || 0;
    return ts >= cutOff;
  });
  console.log(`\nSelecionado: A partir de ${dateStr} (${filteredEntries.length} itens)`);
  iniciarExtracao(filteredEntries, rlInstance);
}

function iniciarExtracao(entriesToExtract, rlInstance) {
  if (rlInstance) rlInstance.close();

  if (entriesToExtract.length === 0) {
    console.log('Nenhuma linha para extrair baseada nos critérios selecionados.');
    process.exit(0);
  }

  // Cria pastas de destino se não existirem
  if (!fs.existsSync(targetImagesDir)) {
    try {
      fs.mkdirSync(targetImagesDir, { recursive: true });
      console.log(`Pasta de imagens criada: ${targetImagesDir}`);
    } catch (err) {
      console.error(`ERRO ao criar pasta de destino: ${err.message}`);
      process.exit(1);
    }
  }

  // Função para escapar texto para CSV
  function escapeCSV(text) {
    if (text.includes('"') || text.includes(',') || text.includes('\n') || text.includes('\r')) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  let copiedCount = 0;
  let missingCount = 0;
  // Mescla com o labels.csv existente: antes o arquivo era regravado só com os
  // itens desta extração, e as imagens exportadas antes perdiam o rótulo.
  const labels = readLabelsCsv(targetLabelsFile);
  const previousCount = labels.size;
  const newExtraidos = new Set(extraidos);

  for (const [key, text] of entriesToExtract) {
    const srcPath = path.join(sourceImagesRoot, key.replace(/\//g, path.sep));

    if (!fs.existsSync(srcPath)) {
      console.warn(`AVISO: Imagem não encontrada localmente: ${srcPath}`);
      missingCount++;
      continue;
    }

    const flatFileName = key.replace(/\//g, '_');
    const destPath = path.join(targetImagesDir, flatFileName);

    try {
      fs.copyFileSync(srcPath, destPath);
      labels.set(flatFileName, text);
      copiedCount++;
      newExtraidos.add(key);
    } catch (err) {
      console.error(`Erro ao copiar imagem ${srcPath}: ${err.message}`);
      missingCount++;
    }
  }

  // Grava labels.csv
  try {
    const labelsDir = path.dirname(targetLabelsFile);
    if (!fs.existsSync(labelsDir)) {
      fs.mkdirSync(labelsDir, { recursive: true });
    }
    const csvLines = ['file_name,text'];
    for (const [fileName, text] of labels) csvLines.push(`${fileName},${escapeCSV(text)}`);
    fs.writeFileSync(targetLabelsFile, csvLines.join('\n'), 'utf8');
    console.log(`labels.csv gravado: ${labels.size} linhas (${previousCount} já existentes, ${copiedCount} exportadas agora).`);
  } catch (err) {
    console.error(`Erro ao gravar labels.csv em ${targetLabelsFile}: ${err.message}`);
  }

  // Atualiza db.json com os novos extraidos
  try {
    dbContent.extraidos = Array.from(newExtraidos);
    fs.writeFileSync(dbPath, JSON.stringify(dbContent, null, 2), 'utf8');
    console.log('Histórico de extração atualizado no db.json.');
  } catch (err) {
    console.error('Erro ao salvar histórico de extração no db.json', err);
  }

  console.log(`\n--- Resumo ---`);
  console.log(`Transcrições no DB: ${Object.keys(transcricoes).length}`);
  console.log(`Imagens copiadas com sucesso: ${copiedCount}`);
  if (missingCount > 0) {
    console.warn(`Imagens ausentes/com erro: ${missingCount}`);
  }
  console.log('----------------------------------------------');
}
