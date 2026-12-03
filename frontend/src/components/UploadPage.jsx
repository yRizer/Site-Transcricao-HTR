import React, { useState, useRef, useCallback } from 'react';
import axios from 'axios';
import { Upload, Loader, CheckCircle, XCircle, FileImage, FileText } from 'lucide-react';

const API = '';

export default function UploadPage() {
  const [files, setFiles] = useState([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [jobId, setJobId] = useState(null);
  const [jobStatus, setJobStatus] = useState(null); // pending | processing | done | error
  const [jobLog, setJobLog] = useState([]);
  const [resultados, setResultados] = useState([]);
  const inputRef = useRef(null);
  const pollingRef = useRef(null);

  const onDrop = useCallback((e) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/') || f.type === 'application/pdf');
    setFiles(prev => [...prev, ...dropped]);
  }, []);

  const onFileInput = (e) => {
    const selected = Array.from(e.target.files).filter(f => f.type.startsWith('image/') || f.type === 'application/pdf');
    setFiles(prev => [...prev, ...selected]);
  };

  const removeFile = (index) => {
    setFiles(prev => prev.filter((_, i) => i !== index));
  };

  const startPolling = (id) => {
    pollingRef.current = setInterval(async () => {
      try {
        const { data } = await axios.get(`${API}/api/job/${id}`);
        setJobStatus(data.status);
        setJobLog(data.log || []);

        if (data.status === 'done') {
          clearInterval(pollingRef.current);
          const resultRes = await axios.get(`${API}/api/resultados/${id}`);
          setResultados(resultRes.data);
        } else if (data.status === 'error') {
          clearInterval(pollingRef.current);
        }
      } catch (err) {
        console.error('Erro no polling:', err);
      }
    }, 2000); // a cada 2 segundos
  };

  const handleSubmit = async () => {
    if (files.length === 0) return;

    const formData = new FormData();
    files.forEach(f => formData.append('imagens', f));

    try {
      setJobStatus('pending');
      setJobLog(['Enviando imagens para o servidor...']);
      setResultados([]);

      const { data } = await axios.post(`${API}/api/processar`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      setJobId(data.jobId);
      setJobLog(prev => [...prev, `Job iniciado: ${data.jobId}`]);
      startPolling(data.jobId);
    } catch (err) {
      console.error(err);
      setJobStatus('error');
      setJobLog(['Erro ao enviar imagens ao servidor.']);
    }
  };

  const reset = () => {
    clearInterval(pollingRef.current);
    setFiles([]);
    setJobId(null);
    setJobStatus(null);
    setJobLog([]);
    setResultados([]);
  };

  const isProcessing = jobStatus === 'pending' || jobStatus === 'processing';
  const isDone = jobStatus === 'done';
  const isError = jobStatus === 'error';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>

      {/* Zona de drop */}
      {!jobStatus && (
        <>
          <div
            onDrop={onDrop}
            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
            onDragLeave={() => setIsDragOver(false)}
            onClick={() => inputRef.current?.click()}
            style={{
              border: `2px dashed ${isDragOver ? '#8B1C1C' : 'rgba(255,255,255,0.2)'}`,
              borderRadius: '12px',
              padding: '3rem',
              textAlign: 'center',
              cursor: 'pointer',
              background: isDragOver ? 'rgba(139,28,28,0.1)' : 'rgba(0,0,0,0.2)',
              transition: 'all 0.2s',
            }}
          >
            <Upload size={40} style={{ color: '#8B1C1C', marginBottom: '1rem' }} />
            <p style={{ fontWeight: 600, fontSize: '1.1rem' }}>Arraste imagens ou PDFs aqui</p>
            <p style={{ color: '#94a3b8', marginTop: '0.5rem' }}>ou clique para selecionar</p>
            <input ref={inputRef} type="file" multiple accept="image/*,.pdf,application/pdf" style={{ display: 'none' }} onChange={onFileInput} />
          </div>

          {files.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <h3 style={{ color: '#cbd5e1', marginBottom: '0.5rem' }}>{files.length} arquivo(s) selecionado(s)</h3>
              <div style={{ maxHeight: '200px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {files.map((f, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.05)', borderRadius: '6px', padding: '0.5rem 0.8rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      {f.type === 'application/pdf' 
                        ? <FileText size={16} style={{ color: '#ef4444' }} />
                        : <FileImage size={16} style={{ color: '#8B1C1C' }} />
                      }
                      <span style={{ fontSize: '0.9rem', color: '#e2e8f0' }}>{f.name}</span>
                      {f.type === 'application/pdf' && <span style={{ fontSize: '0.7rem', color: '#94a3b8', background: 'rgba(255,255,255,0.08)', padding: '0.15rem 0.4rem', borderRadius: '4px' }}>PDF</span>}
                    </div>
                    <button type="button" onClick={() => removeFile(i)} style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '1.1rem' }}>✕</button>
                  </div>
                ))}
              </div>
              <button onClick={handleSubmit} className="btn-primary" style={{ marginTop: '0.5rem', flexGrow: 0 }}>
                <Upload size={18} /> Processar com YOLO
              </button>
            </div>
          )}
        </>
      )}

      {/* Status do Job */}
      {jobStatus && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            {isProcessing && <Loader size={24} style={{ color: '#8B1C1C', animation: 'spin 1s linear infinite' }} />}
            {isDone && <CheckCircle size={24} style={{ color: '#10b981' }} />}
            {isError && <XCircle size={24} style={{ color: '#ef4444' }} />}
            <span style={{ fontWeight: 600, fontSize: '1.1rem' }}>
              {isProcessing && 'Processando...'}
              {isDone && 'Processamento concluído!'}
              {isError && 'Erro no processamento'}
            </span>
          </div>

          {/* Log */}
          <div style={{ background: 'rgba(0,0,0,0.5)', borderRadius: '8px', padding: '1rem', maxHeight: '200px', overflowY: 'auto', fontFamily: 'monospace', fontSize: '0.8rem', color: '#94a3b8' }}>
            {jobLog.map((line, i) => <div key={i}>{line}</div>)}
            {isProcessing && <div style={{ color: '#8B1C1C' }}>▋</div>}
          </div>

          {/* Resultados */}
          {resultados.length > 0 && (
            <div>
              <h3 style={{ marginBottom: '0.75rem' }}>{resultados.length} arquivo(s) gerado(s)</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '0.75rem' }}>
                {resultados.map((r, i) => (
                  <div key={i} style={{ background: 'rgba(0,0,0,0.3)', borderRadius: '8px', overflow: 'hidden', border: '1px solid rgba(255,255,255,0.1)' }}>
                    <img src={r.url} alt={r.filename} style={{ width: '100%', objectFit: 'contain', maxHeight: '100px' }} />
                    <p style={{ fontSize: '0.75rem', color: '#94a3b8', padding: '0.4rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.filename}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(isDone || isError) && (
            <button onClick={reset} className="btn-secondary" style={{ flexGrow: 0 }}>Processar novas imagens</button>
          )}
        </div>
      )}

      <style>{`@keyframes spin { to { transform: rotate(360deg); }}`}</style>
    </div>
  );
}
