const express = require('express'); // nodemon trigger
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const { pdfToImg } = require('pdftoimg-js');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// ─── Imagens existentes (transcriber atual) ───────────────────────────────────
const imagesDir = path.join(__dirname, '../Ordenar linhas');
app.use('/images', express.static(imagesDir));

// ─── Pastas de resultados de jobs (cada job tem sua pasta) ────────────────────
const jobsDir = path.join(__dirname, 'jobs');
if (!fs.existsSync(jobsDir)) fs.mkdirSync(jobsDir, { recursive: true });
app.use('/job-images', express.static(jobsDir));

// ─── DB de transcrições ───────────────────────────────────────────────────────
const dbPath = path.join(__dirname, 'db.json');
if (!fs.existsSync(dbPath)) {
  fs.writeFileSync(dbPath, JSON.stringify({ transcricoes: {} }, null, 2));
}

// ─── Jobs em memória ──────────────────────────────────────────────────────────
// { [jobId]: { status: 'pending'|'processing'|'done'|'error', log: [...], resultFolder: '' } }
const jobs = {};

// ─── Multer: salva uploads em /tmp/htr-uploads ────────────────────────────────
const uploadTmpDir = path.join(__dirname, 'tmp-uploads');
if (!fs.existsSync(uploadTmpDir)) fs.mkdirSync(uploadTmpDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadTmpDir),
  filename: (req, file, cb) => cb(null, file.originalname),
});
const upload = multer({ storage });

// ─── Conversão de PDF para imagens JPG ────────────────────────────────────────
async function convertPdfToImages(pdfPath) {
  const pdfName = path.basename(pdfPath, '.pdf');
  const pages = await pdfToImg(pdfPath, {
    imgType: 'jpg',
    pages: 'all',
    scale: 5, // boa resolução para HTR
  });

  // pages é um array de data URIs (base64)
  const pagesArray = Array.isArray(pages) ? pages : [pages];
  const imagePaths = [];

  for (let i = 0; i < pagesArray.length; i++) {
    const dataUri = pagesArray[i];
    // Remove o prefixo data:image/jpeg;base64,
    const base64Data = dataUri.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');
    const imgName = `${pdfName}_pagina_${String(i + 1).padStart(3, '0')}.jpg`;
    const imgPath = path.join(uploadTmpDir, imgName);
    fs.writeFileSync(imgPath, buffer);
    imagePaths.push(imgPath);
  }

  // Remove o PDF original
  try { fs.unlinkSync(pdfPath); } catch (_) { }

  return imagePaths;
}

// ─── Container do projeto "Transcrição HTR" ──────────────────────────────────
// O devcontainer agora tem nome fixo (htr-dev). Para usar outro container: HTR_CONTAINER=<id ou nome>.
const CONTAINER_ID = process.env.HTR_CONTAINER || 'htr-dev';
// Symlink ASCII que criaremos dentro do container apontando para o workspace
const DOCKER_SYMLINK = '/tmp/ws';
// Contrato de pastas do pipeline (ver libs/htr_common/htr_common/contract.py no projeto HTR)
const DOCKER_INPUT = `${DOCKER_SYMLINK}/data/pipeline/inbox`;
const DOCKER_OUTPUT = `${DOCKER_SYMLINK}/data/pipeline/output`;

function runDockerCommand(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn('docker', args);
    let out = '';
    let err = '';
    proc.stdout.on('data', d => { out += d.toString(); });
    proc.stderr.on('data', d => { err += d.toString(); });
    proc.on('exit', code => {
      if (code === 0) resolve(out);
      else reject(new Error(err || `Exit code ${code}`));
    });
    proc.on('error', reject);
  });
}

// Cria o symlink ASCII uma vez ao iniciar o servidor
async function setupDockerSymlink() {
  try {
    await runDockerCommand([
      'exec', CONTAINER_ID,
      'bash', '-c', 'ln -sfn "/workspaces/Transcrição HTR" /tmp/ws'
    ]);
    console.log('[Docker] Symlink /tmp/ws criado com sucesso.');
  } catch (e) {
    console.error('[Docker] AVISO: Não foi possível criar symlink:', e.message);
  }
}
setupDockerSymlink();

async function processJob(jobId, filePaths) {
  const job = jobs[jobId];
  const addLog = (msg) => { job.log.push(msg); console.log(`[Job ${jobId}] ${msg}`); };

  try {
    job.status = 'processing';

    // Garante que o symlink existe
    await runDockerCommand([
      'exec', CONTAINER_ID,
      'bash', '-c', `ln -sfn "/workspaces/Transcrição HTR" /tmp/ws && mkdir -p ${DOCKER_INPUT} ${DOCKER_OUTPUT}`
    ]);

    addLog('Limpando pasta de entrada no Docker para a nova fila de processamento...');
    await runDockerCommand(['exec', CONTAINER_ID, 'find', DOCKER_INPUT, '-maxdepth', '1', '-type', 'f', '-delete']);

    // Converte PDFs em imagens antes de copiar
    addLog('Verificando arquivos para conversão de PDFs...');
    const finalFilePaths = [];
    for (const filePath of filePaths) {
      const ext = path.extname(filePath).toLowerCase();
      if (ext === '.pdf') {
        addLog(`  Convertendo PDF: ${path.basename(filePath)}...`);
        try {
          const convertedImages = await convertPdfToImages(filePath);
          addLog(`  → ${convertedImages.length} página(s) extraída(s) do PDF.`);
          finalFilePaths.push(...convertedImages);
        } catch (err) {
          addLog(`  ERRO ao converter PDF ${path.basename(filePath)}: ${err.message}`);
        }
      } else {
        finalFilePaths.push(filePath);
      }
    }

    const processedFolders = finalFilePaths.map(f => path.basename(f, path.extname(f)));
    job.processedFolders = processedFolders;

    addLog(`Copiando ${finalFilePaths.length} imagem(ns) para o Docker...`);
    for (const filePath of finalFilePaths) {
      const filename = path.basename(filePath);
      await runDockerCommand(['cp', filePath, `${CONTAINER_ID}:${DOCKER_INPUT}/${filename}`]);
      addLog(`  Copiado: ${filename}`);
    }

    addLog('Executando o pipeline HTR no Docker... (pode levar alguns minutos)');
    await new Promise((resolve, reject) => {
      // Respeita HTR_MODE do .env do projeto HTR (sequential ou parallel).
      const proc = spawn('docker', [
        'exec',
        '--workdir', `${DOCKER_SYMLINK}`,
        CONTAINER_ID,
        'python', '-u', '-m', 'htr_pipeline', 'run'
      ]);

      proc.stdin.end();

      proc.stdout.on('data', (d) => {
        d.toString().split('\n').filter(l => l.trim()).forEach(line => {
          job.log.push(`[YOLO] ${line}`);
        });
      });
      proc.stderr.on('data', (d) => {
        d.toString().split('\n').filter(l => l.trim()).forEach(line => {
          job.log.push(`[info] ${line}`);
        });
      });
      proc.on('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Script encerrou com código ${code}`));
      });
      proc.on('error', reject);
    });
    addLog('Script Python finalizado com sucesso!');
    addLog('Resultados prontos — servindo direto do Docker.');

    // Limpa uploads temporários
    for (const f of finalFilePaths) {
      try { fs.unlinkSync(f); } catch (_) { }
    }

    job.status = 'done';
    job.resultFolder = jobId;
    addLog('Processamento concluído!');
  } catch (error) {
    job.status = 'error';
    job.log.push(`ERRO: ${error.message}`);
    console.error(`[Job ${jobId}] ERRO:`, error.message);
  }
}

// ─── ROTAS ────────────────────────────────────────────────────────────────────

// POST /api/processar — recebe imagens, inicia job em background
app.post('/api/processar', upload.array('imagens', 50), (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'Nenhuma imagem foi enviada.' });
  }

  const jobId = uuidv4();
  jobs[jobId] = { status: 'pending', log: [], resultFolder: null };

  const filePaths = req.files.map(f => f.path);

  // Inicia em background, não aguarda
  processJob(jobId, filePaths);

  res.json({ jobId, message: 'Processamento iniciado em background.' });
});

// GET /api/job/:id — consulta status do job
app.get('/api/job/:id', (req, res) => {
  const job = jobs[req.params.id];
  if (!job) return res.status(404).json({ error: 'Job não encontrado.' });
  res.json(job);
});

// GET /api/resultados/:jobId — lista imagens das subpastas do resultado_final via Docker
app.get('/api/resultados/:jobId', async (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];
  if (!job || job.status !== 'done') {
    return res.status(404).json({ error: 'Job não encontrado ou não concluído.' });
  }

  try {
    // Lista recursivamente as imagens dentro de resultado_final via Docker
    const output = await runDockerCommand([
      'exec', CONTAINER_ID,
      'find', DOCKER_OUTPUT, '-type', 'f', '-name', '*.jpg', '-o', '-name', '*.png', '-o', '-name', '*.jpeg'
    ]);

    const files = output.trim().split('\n').filter(f => f.trim());
    const allFiles = files.map(fullPath => {
      const relativePath = fullPath.replace(DOCKER_OUTPUT + '/', '');
      return {
        filename: path.basename(fullPath),
        folder: path.dirname(relativePath),
        url: `/api/docker-image/${encodeURIComponent(relativePath)}`,
      };
    });

    const jobFolders = job.processedFolders || [];
    const filteredFiles = allFiles.filter(file => {
      const topLevelFolder = file.folder.replace(/\\/g, '/').split('/')[0];
      return jobFolders.includes(topLevelFolder);
    });

    res.json(filteredFiles);
  } catch (error) {
    console.error('Erro ao listar resultados:', error);
    res.status(500).json({ error: 'Erro ao listar resultados do Docker.' });
  }
});

// GET /api/docker-image/:path — serve imagem do Docker com cache local
app.get('/api/docker-image/:filepath', async (req, res) => {
  const filePath = decodeURIComponent(req.params.filepath);
  // Só arquivos dentro da pasta de saída do pipeline: nada de caminho absoluto ou "..".
  if (path.isAbsolute(filePath) || filePath.split(/[\\/]/).includes('..')) {
    return res.status(400).end();
  }
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
  res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');

  // Verifica cache local primeiro
  const cacheDir = path.join(jobsDir, '_cache');
  const cachePath = path.join(cacheDir, filePath.replace(/\//g, path.sep));

  if (fs.existsSync(cachePath)) {
    return res.sendFile(cachePath);
  }

  // Busca do Docker e salva no cache
  try {
    const fullPath = `${DOCKER_OUTPUT}/${filePath}`;
    const proc = spawn('docker', ['exec', CONTAINER_ID, 'cat', fullPath]);
    const chunks = [];

    proc.stdout.on('data', chunk => chunks.push(chunk));
    proc.stderr.on('data', () => { });

    proc.on('exit', code => {
      if (code !== 0) return res.status(404).end();

      const buffer = Buffer.concat(chunks);
      // Salva no cache em background
      const dir = path.dirname(cachePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFile(cachePath, buffer, () => { });

      res.send(buffer);
    });
    proc.on('error', () => res.status(500).end());
  } catch (error) {
    res.status(500).json({ error: 'Erro ao servir imagem.' });
  }
});

// ─── Rotas de transcrição (lê do Docker) ──────────────────────────────────────

// GET /api/documentos — lista as subpastas de resultado_final com progresso
app.get('/api/documentos', async (req, res) => {
  try {
    // Busca todas as linhas recortadas de uma vez para contar o total por pasta
    const output = await runDockerCommand([
      'exec', CONTAINER_ID,
      'find', DOCKER_OUTPUT, '-type', 'f'
    ]);

    const lines = output.trim().split('\n').filter(f => f.trim() && path.basename(f).startsWith('linha_recortada_') && (f.endsWith('.jpg') || f.endsWith('.png')));
    const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));

    // Agrupa por pasta
    const docMap = {};
    for (const fullPath of lines) {
      const dirPath = path.dirname(fullPath);
      const name = path.basename(dirPath);
      const filename = path.basename(fullPath);
      const dbKey = `${name}/${filename}`;

      if (!docMap[name]) {
        docMap[name] = { name, path: name, total: 0, concluidos: 0 };
      }
      docMap[name].total++;
      if (db.transcricoes[dbKey] !== undefined) {
        docMap[name].concluidos++;
      }
    }

    const folders = Object.values(docMap);
    folders.sort((a, b) => a.name.localeCompare(b.name));
    res.json(folders);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Erro ao listar documentos.' });
  }
});

// DELETE /api/documentos/:docName — exclui um documento processado
app.delete('/api/documentos/:docName', async (req, res) => {
  try {
    const docName = req.params.docName;
    // O nome vem da URL: só aceita o nome de uma pasta de página, nunca um caminho.
    if (!docName || docName === '.' || docName === '..' || /[\\/\0]/.test(docName)) {
      return res.status(400).json({ error: 'Nome de documento inválido.' });
    }
    const docPath = `${DOCKER_OUTPUT}/${docName}`;
    console.log(`[Delete] Tentando excluir: "${docPath}"`);

    // Argumentos separados (sem shell): parênteses e aspas no nome não quebram o comando
    // e o nome não pode injetar outros comandos.
    await runDockerCommand(['exec', CONTAINER_ID, 'rm', '-rf', '--', docPath]);

    // Remove transcrições do db.json
    const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    const keysToRemove = Object.keys(db.transcricoes).filter(k => k.startsWith(`${docName}/`));
    keysToRemove.forEach(k => delete db.transcricoes[k]);
    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));

    // Remove cache local
    const cacheDir = path.join(jobsDir, '_cache', docName);
    if (fs.existsSync(cacheDir)) {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }

    console.log(`[Delete] Documento "${docName}" removido com sucesso.`);
    res.json({ success: true, message: `Documento "${docName}" removido.` });
  } catch (error) {
    console.error('Erro ao excluir documento:', error.message);
    res.status(500).json({ error: 'Erro ao excluir documento.' });
  }
});

// GET /api/linhas/:docName — lista as linhas recortadas de um documento específico
app.get('/api/linhas/:docName', async (req, res) => {
  try {
    const docName = req.params.docName;
    const docPath = `${DOCKER_OUTPUT}/${docName}`;

    const output = await runDockerCommand([
      'exec', CONTAINER_ID,
      'find', docPath, '-maxdepth', '1', '-type', 'f'
    ]);

    const allFiles = output.trim().split('\n').filter(f => f.trim()).map(f => path.basename(f));
    const linhaFiles = allFiles.filter(f => f.startsWith('linha_recortada_') && (f.endsWith('.jpg') || f.endsWith('.png')));
    linhaFiles.sort();

    const originalImageFile = allFiles.find(f => f.startsWith('resultado_visual_poligonos.')) || 'resultado_visual_poligonos.jpg';

    const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));

    let coordenadas = {};
    try {
      const coordOutput = await runDockerCommand([
        'exec', CONTAINER_ID,
        'cat', `${docPath}/coordenadas.json`
      ]);
      coordenadas = JSON.parse(coordOutput);
    } catch (e) {
      console.log(`[Info] coordenadas.json não encontrado ou inválido para ${docName}`);
    }

    const result = linhaFiles.map((filename, index) => {
      const idSemExtensao = filename.replace(/\.[^/.]+$/, ""); // remove extension (ex: linha_recortada_001.png -> linha_recortada_001)
      const htrText = (coordenadas[idSemExtensao] && coordenadas[idSemExtensao].texto_previsto) 
                      ? coordenadas[idSemExtensao].texto_previsto 
                      : '';
      const coordenadasDp = (coordenadas[idSemExtensao] && coordenadas[idSemExtensao].coordenadas_globais_dp) 
                      ? coordenadas[idSemExtensao].coordenadas_globais_dp 
                      : null;
      const confiancaFrase = (coordenadas[idSemExtensao] && coordenadas[idSemExtensao].confianca_frase !== undefined)
                      ? coordenadas[idSemExtensao].confianca_frase
                      : null;
      const detalhesTokens = (coordenadas[idSemExtensao] && coordenadas[idSemExtensao].detalhes_tokens)
                      ? coordenadas[idSemExtensao].detalhes_tokens
                      : [];

      return {
        id: `${docName}/${filename}`,
        url: `/api/docker-image/${encodeURIComponent(docName + '/' + filename)}`,
        originalImage: `/api/docker-image/${encodeURIComponent(docName + '/' + originalImageFile)}`,
        transcricao: db.transcricoes[`${docName}/${filename}`] !== undefined ? db.transcricoes[`${docName}/${filename}`] : null,
        htrText,
        confiancaFrase,
        detalhesTokens,
        coordenadasDp,
        index,
      };
    });

    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Erro ao listar linhas.' });
  }
});

// GET /api/linhas — fallback: lista da pasta local antiga "Ordenar linhas"
app.get('/api/linhas', (req, res) => {
  try {
    if (!fs.existsSync(imagesDir)) {
      return res.json([]);
    }
    const files = fs.readdirSync(imagesDir);
    const linhas = files.filter(f => f.startsWith('linha_recortada_') && (f.endsWith('.jpg') || f.endsWith('.png')));
    linhas.sort();

    const originalImageFile = files.find(f => f.startsWith('resultado_visual_poligonos.')) || 'resultado_visual_poligonos.jpg';

    const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    const result = linhas.map((filename, index) => ({
      id: filename,
      url: `/images/${filename}`,
      originalImage: `/images/${originalImageFile}`,
      transcricao: db.transcricoes[filename] || '',
      index,
    }));
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Erro ao listar linhas' });
  }
});

app.post('/api/salvar-transcricao', (req, res) => {
  try {
    const { id, texto } = req.body;
    const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    db.transcricoes[id] = texto;
    
    if (!db.timestamps) db.timestamps = {};
    db.timestamps[id] = Date.now();

    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
    res.json({ success: true, id, texto });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Erro ao salvar transcrição' });
  }
});

app.post('/api/remover-transcricao', (req, res) => {
  try {
    const { id } = req.body;
    const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    
    if (db.transcricoes[id] !== undefined) {
      delete db.transcricoes[id];
    }
    if (db.timestamps && db.timestamps[id]) {
      delete db.timestamps[id];
    }
    
    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
    res.json({ success: true, id });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Erro ao remover transcrição' });
  }
});

app.post('/api/extrair-db', (req, res) => {
  try {
    const { mode, date } = req.body;
    let cmd = `node extractDB.js --mode=${mode || 1}`;
    if (mode === '3' && date) {
      cmd += ` --date=${date}`;
    }
    
    const { exec } = require('child_process');
    exec(cmd, { cwd: __dirname }, (error, stdout, stderr) => {
      if (error) {
        console.error('Erro na extração:', error);
        return res.status(500).json({ error: 'Erro ao executar extração', details: stderr });
      }
      res.json({ success: true, message: stdout });
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ─── Servir o Frontend em Produção ──────────────────────────────────────────────
const frontendDist = path.join(__dirname, '../frontend/dist');
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  // Fallback para SPA (qualquer rota que não seja /api, /images, etc)
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/images/') && !req.url.startsWith('/job-images/')) {
      res.sendFile(path.join(frontendDist, 'index.html'));
    } else {
      next();
    }
  });
}

app.listen(PORT, () => {
  console.log(`Backend rodando na porta ${PORT}`);
});
