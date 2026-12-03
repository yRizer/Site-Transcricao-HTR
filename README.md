# Site Transcrição HTR

Plataforma web de **revisão humana** das transcrições automáticas de manuscritos do
Arquivo Histórico Pinhalense. O modelo lê cada linha e entrega um rascunho; aqui uma
pessoa confere, corrige e salva. As correções voltam para o treino do modelo.

Funciona junto com a **[Plataforma HTR](https://github.com/yRizer/Plataforma-HTR)**, que faz a
detecção das linhas (YOLO) e a leitura do texto (TrOCR).

```
  upload (PDF/imagens)
        │
        ▼
  Plataforma HTR ──► linhas recortadas + texto previsto + confiança por token
        │
        ▼
  este site: revisão linha a linha ──► db.json
        │
        ├──► "Extrair DB" ──► dataset (imagens + labels.csv) ──► novo treino do TrOCR
        └──► RAG: busca no acervo usando o texto revisado
```

## O que a revisão oferece

- Documento original com os polígonos de cada linha, com zoom e arraste; a linha atual fica destacada.
- Rascunho do modelo já no campo de texto, para corrigir em vez de digitar do zero.
- **Raio-X de confiança**: cada trecho do texto previsto colorido pela probabilidade que o modelo deu a ele.
- Ordenação **pela menor confiança**, para revisar primeiro onde o modelo mais erra.
- `Enter` salva e avança, `Shift+Enter` quebra a linha; dá para desfazer e marcar linha em branco.
- Upload de PDF ou imagens: o PDF vira páginas JPG e o pipeline roda com o log ao vivo na tela.
- **Extrair DB**: exporta só as revisões novas, tudo, ou a partir de uma data, mesclando com o `labels.csv` existente.

## Stack

| Parte | Tecnologias |
|---|---|
| Front-end | React 19, Vite, React Router, Axios, Lucide |
| Back-end | Node.js, Express 5, Multer, pdftoimg-js |
| Integração | Docker (`docker exec` no container `htr-dev` da Plataforma HTR) |

## Rodando

Pré-requisitos: Node 20+ e o devcontainer da Plataforma HTR em execução (container `htr-dev`),
na pasta vizinha `../Transcrição HTR`.

```bash
npm install && npm install --prefix backend && npm install --prefix frontend
npm run dev            # backend na porta 3001 + Vite na 5173
```

Para usar a versão de produção: `npm run build --prefix frontend` e depois `iniciar.bat`
(o Express serve o `frontend/dist`).

Variáveis opcionais: `PORT` (padrão 3001), `HTR_CONTAINER` (padrão `htr-dev`) e
`HTR_PROJECT_DIR` (pasta da Plataforma HTR usada pelo `extractDB.js`).

## Dados

`backend/db.json` (as revisões), `backend/jobs/` (cache das imagens) e `backend/tmp-uploads/`
ficam fora do git. O `db.json` é criado vazio na primeira execução.

O contrato entre os dois projetos (pastas, `coordenadas.json` e chaves das revisões) está em
[docs/integracao-site.md](https://github.com/yRizer/Plataforma-HTR/blob/main/docs/integracao-site.md)
na Plataforma HTR.

> Ferramenta de uso local: não tem autenticação e não deve ser exposta na internet sem uma.
