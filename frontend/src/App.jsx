import React, { useState, useEffect, useRef } from 'react';
import { Routes, Route, Link, useLocation } from 'react-router-dom';
import axios from 'axios';
import { ChevronLeft, ChevronRight, CheckCircle, Upload, Trash2, Download } from 'lucide-react';
import ZoomableImage from './components/ZoomableImage';
import UploadPage from './components/UploadPage';
import './index.css';

// ─── Transcriber Page ──────────────────────────────────────────────────────────
function TranscriberPage() {
  const [documentos, setDocumentos] = useState([]);
  const [selectedDoc, setSelectedDoc] = useState('');
  const [linhas, setLinhas] = useState([]);
  const [sortBy, setSortBy] = useState('index');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [transcricaoAtual, setTranscricaoAtual] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isDocSelectOpen, setIsDocSelectOpen] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedForDelete, setSelectedForDelete] = useState([]);
  const [deleting, setDeleting] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState({});
  const selectedDocRef = useRef(null);

  useEffect(() => {
    if (isDocSelectOpen && selectedDocRef.current) {
      selectedDocRef.current.scrollIntoView({ block: 'center' });
    }
  }, [isDocSelectOpen]);

  const sortedLinhas = React.useMemo(() => {
    let arr = [...linhas];
    if (sortBy === 'confidence') {
      arr.sort((a, b) => {
        const confA = a.confiancaFrase !== null ? a.confiancaFrase : 1.0;
        const confB = b.confiancaFrase !== null ? b.confiancaFrase : 1.0;
        return confA - confB;
      });
    } else {
      arr.sort((a, b) => a.index - b.index);
    }
    return arr;
  }, [linhas, sortBy]);


  // Busca a lista de documentos processados
  
  const groupedDocs = React.useMemo(() => {
    const groups = {};
    documentos.forEach(doc => {
      const match = doc.name.match(/(.*)_(?:pagina|pag)_(\d+.*)/i);
      let parentName = doc.name;
      let pageName = doc.name;
      
      if (match) {
        parentName = match[1];
        pageName = `Página ${match[2]}`;
      } else {
        parentName = "Outros";
      }

      if (!groups[parentName]) {
        groups[parentName] = { name: parentName, pages: [], total: 0, concluidos: 0 };
      }
      groups[parentName].pages.push({ ...doc, pageName });
      groups[parentName].total += doc.total;
      groups[parentName].concluidos += doc.concluidos;
    });
    return Object.values(groups).sort((a,b) => a.name.localeCompare(b.name));
  }, [documentos]);

  useEffect(() => {
    const fetchDocs = async () => {
      try {
        const res = await axios.get('/api/documentos');
        setDocumentos(res.data);
        if (res.data.length > 0) {
          const savedDoc = localStorage.getItem('htr_selectedDoc');
          const docExists = res.data.find(d => d.path === savedDoc);
          if (docExists) {
            setSelectedDoc(savedDoc);
          } else {
            setSelectedDoc(res.data[0].path);
            localStorage.setItem('htr_selectedDoc', res.data[0].path);
          }
        } else {
          // Fallback: carrega do folder local antigo
          fetchLinhas('');
        }
      } catch (e) {
        // Fallback: carrega do folder local antigo
        fetchLinhas('');
      }
    };
    fetchDocs();
  }, []);

  const toggleDeleteSelection = (docPath) => {
    setSelectedForDelete(prev =>
      prev.includes(docPath) ? prev.filter(p => p !== docPath) : [...prev, docPath]
    );
  };

  const handleBatchDelete = async () => {
    if (selectedForDelete.length === 0) return;
    const nomes = selectedForDelete.map(p => documentos.find(d => d.path === p)?.name || p).join('\n  - ');
    if (!confirm(`Tem certeza que deseja excluir ${selectedForDelete.length} documento(s)?\n\n  - ${nomes}\n\nTodas as transcrições serão perdidas.`)) return;

    setDeleting(true);
    try {
      for (const docPath of selectedForDelete) {
        await axios.delete(`/api/documentos/${encodeURIComponent(docPath)}`);
      }
      const novosDocs = documentos.filter(d => !selectedForDelete.includes(d.path));
      setDocumentos(novosDocs);

      if (selectedForDelete.includes(selectedDoc)) {
        if (novosDocs.length > 0) {
          setSelectedDoc(novosDocs[0].path);
          localStorage.setItem('htr_selectedDoc', novosDocs[0].path);
        } else {
          setSelectedDoc('');
          localStorage.removeItem('htr_selectedDoc');
          setLinhas([]);
        }
      }

      setSelectedForDelete([]);
      setDeleteMode(false);
    } catch (err) {
      alert('Erro ao excluir documentos.');
    } finally {
      setDeleting(false);
    }
  };

  // Quando um documento é selecionado, busca suas linhas
  useEffect(() => {
    if (selectedDoc) {
      fetchLinhas(selectedDoc);
    }
  }, [selectedDoc]);

  // Auto-expandir a pasta do documento selecionado
  useEffect(() => {
    if (selectedDoc && groupedDocs.length > 0) {
      const parentFolder = groupedDocs.find(f => f.pages.some(p => p.path === selectedDoc));
      if (parentFolder && !expandedFolders[parentFolder.name]) {
        setExpandedFolders(prev => ({ ...prev, [parentFolder.name]: true }));
      }
    }
  }, [selectedDoc, groupedDocs]);

  // Gera a chave de rascunho para uma linha específica
  const draftKey = (docPath, linhaId) => `htr_draft_${docPath}_${linhaId}`;

  // Carrega o texto a ser exibido: rascunho local > transcrição salva no servidor > sugestão HTR
  const getTextoParaLinha = (docPath, linha) => {
    const draft = localStorage.getItem(draftKey(docPath, linha.id));
    if (draft !== null) return draft;
    return linha.transcricao !== null ? linha.transcricao : (linha.htrText || '');
  };

  const fetchLinhas = async (docName) => {
    setLoading(true);
    try {
      const url = docName
        ? `/api/linhas/${encodeURIComponent(docName)}`
        : '/api/linhas';
      const response = await axios.get(url);
      setLinhas(response.data);
      const maxIndex = response.data.length - 1;
      const savedIndex = parseInt(localStorage.getItem('htr_currentIndex_' + docName), 10);
      const indexToSet = (!isNaN(savedIndex) && savedIndex >= 0 && savedIndex <= maxIndex) ? savedIndex : 0;
      setCurrentIndex(indexToSet);
      if (response.data.length > 0 && response.data[indexToSet]) {
        setTranscricaoAtual(getTextoParaLinha(docName, response.data[indexToSet]));
      }
      setLoading(false);
    } catch (error) {
      console.error('Erro ao buscar linhas:', error);
      setLinhas([]);
      setLoading(false);
    }
  };

  const handleNext = () => {
    if (currentIndex < sortedLinhas.length - 1) {
      const nextIndex = currentIndex + 1;
      setCurrentIndex(nextIndex);
      localStorage.setItem('htr_currentIndex_' + selectedDoc, nextIndex);
      setTranscricaoAtual(getTextoParaLinha(selectedDoc, sortedLinhas[nextIndex]));
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) {
      const prevIndex = currentIndex - 1;
      setCurrentIndex(prevIndex);
      localStorage.setItem('htr_currentIndex_' + selectedDoc, prevIndex);
      setTranscricaoAtual(getTextoParaLinha(selectedDoc, sortedLinhas[prevIndex]));
    }
  };

  const getConfidenceColor = (prob) => {
    const p = Math.max(0, Math.min(1, prob));
    let hue = 0;
    if (p > 0.5) {
      hue = ((p - 0.5) / 0.4) * 120;
      if (hue > 120) hue = 120;
    }
    return `hsl(${hue}, 80%, 35%)`; 
  };

  const handleSaveAndNext = async () => {
    if (linhas.length === 0) return;
    setSaving(true);
    try {
      const currentLinha = linhas[currentIndex];
      const wasUntouched = currentLinha.transcricao === null;
      await axios.post('/api/salvar-transcricao', { id: currentLinha.id, texto: transcricaoAtual });
      
      // Limpa o rascunho local pois o texto já foi salvo no servidor
      localStorage.removeItem(draftKey(selectedDoc, currentLinha.id));

      if (wasUntouched) {
        setDocumentos(prev => prev.map(doc => 
          doc.path === selectedDoc ? { ...doc, concluidos: doc.concluidos + 1 } : doc
        ));
      }

      const novasLinhas = [...linhas];
      novasLinhas[currentIndex].transcricao = transcricaoAtual;
      setLinhas(novasLinhas);
      handleNext();
    } catch (error) {
      alert('Erro ao salvar transcrição');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBlank = async () => {
    if (linhas.length === 0) return;
    setSaving(true);
    try {
      const currentLinha = linhas[currentIndex];
      const textoVazio = '';
      const wasUntouched = currentLinha.transcricao === null;
      await axios.post('/api/salvar-transcricao', { id: currentLinha.id, texto: textoVazio });
      
      // Limpa o rascunho local
      localStorage.removeItem(draftKey(selectedDoc, currentLinha.id));

      if (wasUntouched) {
        setDocumentos(prev => prev.map(doc => 
          doc.path === selectedDoc ? { ...doc, concluidos: doc.concluidos + 1 } : doc
        ));
      }

      const novasLinhas = [...linhas];
      novasLinhas[currentIndex].transcricao = textoVazio;
      setLinhas(novasLinhas);
      setTranscricaoAtual(textoVazio);
      handleNext();
    } catch (error) {
      alert('Erro ao sinalizar linha como vazia');
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async () => {
    if (linhas.length === 0) return;
    setSaving(true);
    try {
      const currentLinha = linhas[currentIndex];
      const wasUntouched = currentLinha.transcricao === null;
      if (wasUntouched) {
        setSaving(false);
        return;
      }
      
      await axios.post('/api/remover-transcricao', { id: currentLinha.id });
      
      setDocumentos(prev => prev.map(doc => 
        doc.path === selectedDoc ? { ...doc, concluidos: Math.max(0, doc.concluidos - 1) } : doc
      ));

      const novasLinhas = [...linhas];
      novasLinhas[currentIndex].transcricao = null;
      setLinhas(novasLinhas);
      
      // Voltar a exibir a sugestão HTR original
      setTranscricaoAtual(currentLinha.htrText || '');
    } catch (error) {
      alert('Erro ao desfazer transcrição');
    } finally {
      setSaving(false);
    }
  };

  // Handler do textarea: salva rascunho local a cada tecla
  const handleTranscricaoChange = (e) => {
    const novoTexto = e.target.value;
    setTranscricaoAtual(novoTexto);
    if (linhas.length > 0 && linhas[currentIndex]) {
      localStorage.setItem(draftKey(selectedDoc, linhas[currentIndex].id), novoTexto);
    }
  };

  // Keybind: Enter = salvar e avançar, Shift+Enter = quebra de linha
  const handleTextareaKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!saving) handleSaveAndNext();
    }
  };


  if (loading) return <div className="empty-state">Carregando...</div>;

  if (linhas.length === 0) {
    return (
      <div className="empty-state">
        <h2>Nenhuma imagem encontrada</h2>
        <p>Processe um documento primeiro na aba <Link to="/upload" style={{ color: 'var(--brand-red)' }}>Upload</Link>.</p>
      </div>
    );
  }

  const currentLinha = sortedLinhas[currentIndex];
  const totalTranscricoes = sortedLinhas.filter(l => l.transcricao !== null).length;

  return (
    <main className="main-content">
      {documentos.length > 0 && (
        <div className="glass-panel" style={{ zIndex: 50, padding: '0.8rem 1.5rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '1rem', position: 'relative' }}>
          <label style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>📄 Documento:</label>
          <div style={{ flex: 1, position: 'relative' }}>
            <div
              onClick={() => setIsDocSelectOpen(!isDocSelectOpen)}
              style={{
                padding: '0.6rem 1rem', borderRadius: '6px', cursor: 'pointer',
                background: 'rgba(255,255,255,0.08)', color: 'white', border: '1px solid rgba(255,255,255,0.1)',
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                transition: 'background 0.2s',
                boxShadow: isDocSelectOpen ? '0 0 0 2px var(--brand-red)' : 'none'
              }}
            >
              <span>{documentos.find(d => d.path === selectedDoc)?.name || 'Selecione um documento'}</span>
              <span style={{ fontSize: '0.8rem', opacity: 0.6 }}>▼</span>
            </div>

            {isDocSelectOpen && (
              <>
                <div
                  onClick={() => { setIsDocSelectOpen(false); setDeleteMode(false); setSelectedForDelete([]); }}
                  style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9 }}
                />
                <div style={{
                  position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '0.5rem',
                  background: '#0f111a', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px',
                  boxShadow: '0 10px 25px rgba(0,0,0,0.5)', zIndex: 10, maxHeight: '400px',
                  display: 'flex', flexDirection: 'column'
                }}>
                  {/* Header do dropdown */}
                  <div style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    padding: '0.5rem 1rem', borderBottom: '1px solid rgba(255,255,255,0.08)',
                    flexShrink: 0
                  }}>
                    <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{documentos.length} documento(s)</span>
                    <button
                      onClick={(e) => { e.stopPropagation(); setDeleteMode(!deleteMode); setSelectedForDelete([]); }}
                      style={{
                        background: deleteMode ? 'rgba(239,68,68,0.15)' : 'transparent',
                        border: deleteMode ? '1px solid rgba(239,68,68,0.3)' : '1px solid rgba(255,255,255,0.1)',
                        color: deleteMode ? '#ef4444' : '#94a3b8',
                        cursor: 'pointer', borderRadius: '4px', padding: '0.25rem 0.6rem',
                        fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.3rem',
                        transition: 'all 0.2s'
                      }}
                    >
                      <Trash2 size={12} /> {deleteMode ? 'Cancelar' : 'Excluir'}
                    </button>
                  </div>

                  {/* Lista de documentos */}
                  <div style={{ overflowY: 'auto', flex: 1 }}>
                    {groupedDocs.map(folder => {
                      const isExpanded = expandedFolders[folder.name];
                      const folderChecked = folder.pages.every(p => selectedForDelete.includes(p.path));
                      const folderIndeterminate = folder.pages.some(p => selectedForDelete.includes(p.path)) && !folderChecked;
                      const folderPreenchido = folder.total > 0 ? Math.round((folder.concluidos / folder.total) * 100) : 0;
                      
                      return (
                        <div key={folder.name}>
                          {/* Folder Item */}
                          <div
                            onClick={() => {
                              if (deleteMode) {
                                // Toggle entire folder
                                if (folderChecked) {
                                  setSelectedForDelete(prev => prev.filter(p => !folder.pages.find(fp => fp.path === p)));
                                } else {
                                  const newPaths = folder.pages.map(p => p.path).filter(p => !selectedForDelete.includes(p));
                                  setSelectedForDelete(prev => [...prev, ...newPaths]);
                                }
                              } else {
                                setExpandedFolders(prev => ({ ...prev, [folder.name]: !isExpanded }));
                              }
                            }}
                            style={{
                              padding: '0.8rem 1rem', cursor: 'pointer', borderBottom: '1px solid rgba(255,255,255,0.05)',
                              background: 'rgba(255,255,255,0.02)',
                              display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.8rem'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1 }}>
                              {deleteMode ? (
                                <div style={{
                                  width: '18px', height: '18px', borderRadius: '4px', flexShrink: 0,
                                  border: folderChecked || folderIndeterminate ? '2px solid #ef4444' : '2px solid rgba(255,255,255,0.2)',
                                  background: folderChecked || folderIndeterminate ? '#ef4444' : 'transparent',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center'
                                }}>
                                  {folderChecked && <span style={{ color: 'white', fontSize: '0.7rem', fontWeight: 'bold' }}>✓</span>}
                                  {folderIndeterminate && <div style={{ width: '8px', height: '2px', background: 'white' }} />}
                                </div>
                              ) : (
                                <span style={{ fontSize: '0.7rem', opacity: 0.7, transform: isExpanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.2s' }}>▶</span>
                              )}
                              <span style={{ fontWeight: 600 }}>📁 {folder.name}</span>
                            </div>
                            
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                              <span style={{ fontSize: '0.75rem', color: '#94a3b8', whiteSpace: 'nowrap' }}>
                                {folder.concluidos} / {folder.total}
                              </span>
                              <div style={{ height: '6px', background: 'rgba(0,0,0,0.4)', borderRadius: '3px', overflow: 'hidden', width: '50px' }}>
                                <div style={{ height: '100%', background: '#10b981', width: `${folderPreenchido}%` }} />
                              </div>
                            </div>
                          </div>

                          {/* Pages (children) */}
                          {isExpanded && folder.pages.map(doc => {
                            const isSelected = selectedDoc === doc.path;
                            const isChecked = selectedForDelete.includes(doc.path);
                            const preenchidoPorcento = doc.total > 0 ? Math.round((doc.concluidos / doc.total) * 100) : 0;

                            return (
                              <div
                                key={doc.path}
                                ref={isSelected ? selectedDocRef : null}
                                onClick={() => {
                                  if (deleteMode) {
                                    toggleDeleteSelection(doc.path);
                                  } else {
                                    setSelectedDoc(doc.path);
                                    localStorage.setItem('htr_selectedDoc', doc.path);
                                    setIsDocSelectOpen(false);
                                  }
                                }}
                                style={{
                                  padding: '0.6rem 1rem 0.6rem 2.5rem', cursor: 'pointer', borderBottom: '1px solid rgba(255,255,255,0.03)',
                                  background: deleteMode && isChecked
                                    ? 'rgba(239,68,68,0.12)'
                                    : isSelected && !deleteMode ? 'var(--brand-red)' : 'transparent',
                                  transition: 'background 0.2s', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                  gap: '0.8rem'
                                }}
                                onMouseEnter={(e) => {
                                  if (deleteMode) {
                                    if (!isChecked) e.currentTarget.style.background = 'rgba(239,68,68,0.06)';
                                  } else if (!isSelected) {
                                    e.currentTarget.style.background = 'rgba(255,255,255,0.05)';
                                  }
                                }}
                                onMouseLeave={(e) => {
                                  if (deleteMode) {
                                    e.currentTarget.style.background = isChecked ? 'rgba(239,68,68,0.12)' : 'transparent';
                                  } else if (!isSelected) {
                                    e.currentTarget.style.background = 'transparent';
                                  }
                                }}
                              >
                                {deleteMode && (
                                  <div style={{
                                    width: '16px', height: '16px', borderRadius: '4px', flexShrink: 0,
                                    border: isChecked ? '2px solid #ef4444' : '2px solid rgba(255,255,255,0.2)',
                                    background: isChecked ? '#ef4444' : 'transparent',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    transition: 'all 0.15s'
                                  }}>
                                    {isChecked && <span style={{ color: 'white', fontSize: '0.6rem', fontWeight: 'bold' }}>✓</span>}
                                  </div>
                                )}
                                <span style={{ fontWeight: isSelected && !deleteMode ? 600 : 400, flex: 1, fontSize: '0.9rem' }}>📄 {doc.pageName}</span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                                  <span style={{ fontSize: '0.7rem', color: isSelected && !deleteMode ? 'white' : '#94a3b8', whiteSpace: 'nowrap' }}>
                                    {doc.concluidos}/{doc.total}
                                  </span>
                                  <div style={{ height: '4px', background: 'rgba(0,0,0,0.4)', borderRadius: '2px', overflow: 'hidden', width: '30px' }}>
                                    <div style={{ height: '100%', background: isSelected && !deleteMode ? 'white' : '#10b981', width: `${preenchidoPorcento}%` }} />
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>

                  {/* Footer: ações de exclusão */}
                  {deleteMode && selectedForDelete.length > 0 && (
                    <div style={{
                      padding: '0.6rem 1rem', borderTop: '1px solid rgba(255,255,255,0.08)',
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0,
                      background: 'rgba(239,68,68,0.05)'
                    }}>
                      <span style={{ fontSize: '0.8rem', color: '#ef4444' }}>
                        {selectedForDelete.length} selecionado(s)
                      </span>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleBatchDelete(); }}
                        disabled={deleting}
                        style={{
                          background: '#ef4444', color: 'white', border: 'none',
                          padding: '0.4rem 1rem', borderRadius: '6px', cursor: 'pointer',
                          fontWeight: 600, fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.4rem',
                          opacity: deleting ? 0.6 : 1, transition: 'opacity 0.2s'
                        }}
                      >
                        <Trash2 size={13} /> {deleting ? 'Excluindo...' : 'Excluir'}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <section className="image-viewer glass-panel">
        <div style={{ display: 'flex', flexDirection: 'column', marginBottom: '1.5rem' }}>
          <h2>Documento Original</h2>
          <div className="image-container" style={{ height: '400px' }}>
            <ZoomableImage 
              src={currentLinha.originalImage} 
              alt="Documento Original" 
              polygonCoordinates={currentLinha.coordenadasDp}
            />
          </div>
        </div>

        <div style={{ minHeight: '250px', display: 'flex', flexDirection: 'column', flex: 1 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0 }}>Linha Focada ({currentLinha.id.split('/').pop()})</h2>
              <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                <select 
                  value={sortBy} 
                  onChange={(e) => { setSortBy(e.target.value); setCurrentIndex(0); }}
                  style={{ background: 'rgba(255,255,255,0.05)', color: 'white', border: '1px solid rgba(255,255,255,0.2)', padding: '0.4rem', borderRadius: '4px', cursor: 'pointer' }}
                >
                  <option value="index" style={{ color: 'black' }}>Ordem Sequencial</option>
                  <option value="confidence" style={{ color: 'black' }}>Priorizar Dúvidas</option>
                </select>
                <div className="progress-indicator">
                  Feitos: {totalTranscricoes} de {sortedLinhas.length}
                </div>
              </div>
            </div>

            {/* Barra de Progresso Visual */}
            <div style={{ display: 'flex', gap: '4px', overflowX: 'auto', paddingBottom: '8px', scrollbarWidth: 'thin', flexWrap: 'wrap' }}>
              {sortedLinhas.map((l, idx) => {
                const isCurrent = idx === currentIndex;
                const isDone = l.transcricao !== null;
                const isBlank = l.transcricao === '';

                let bgColor = 'rgba(255,255,255,0.1)'; // Não feito
                let borderColor = 'transparent';

                if (isDone) {
                  bgColor = isBlank ? 'rgba(148, 163, 184, 0.5)' : '#10b981'; // Cinza se vazio, verde se tem texto
                }
                if (isCurrent) {
                  borderColor = 'white'; // Destaque na linha atual
                  bgColor = isDone ? bgColor : 'var(--brand-red)';
                }

                return (
                  <button
                    key={idx}
                    onClick={() => {
                      setCurrentIndex(idx);
                      localStorage.setItem('htr_currentIndex_' + selectedDoc, idx);
                      setTranscricaoAtual(getTextoParaLinha(selectedDoc, sortedLinhas[idx]));
                    }}
                    title={l.id.split('/').pop()}
                    style={{
                      minWidth: '28px',
                      height: '28px',
                      borderRadius: '4px',
                      background: bgColor,
                      border: `1.5px solid ${borderColor}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '0.75rem',
                      fontWeight: 'bold',
                      color: 'white',
                      cursor: 'pointer',
                      flexShrink: 0,
                      padding: 0
                    }}
                  >
                    {l.index + 1}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="image-container cropped" style={{ flex: 1 }}>
            <ZoomableImage src={currentLinha.url} alt={`Linha ${currentIndex + 1}`} />
          </div>
        </div>
      </section>

      <section className="transcription-panel glass-panel">
        <div className="input-container">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <label style={{ margin: 0 }}>Raio-X de Confiança: {currentLinha.confiancaFrase ? (currentLinha.confiancaFrase * 100).toFixed(1) : 0}%</label>
          </div>
          {currentLinha.detalhesTokens && currentLinha.detalhesTokens.length > 0 ? (
            <div style={{
              display: 'flex', flexWrap: 'wrap', gap: '0.2rem', padding: '0.6rem',
              background: 'rgba(0,0,0,0.4)', borderRadius: '6px', marginBottom: '1rem',
              minHeight: '35px', alignItems: 'center', border: '1px solid rgba(255,255,255,0.05)'
            }}>
              {currentLinha.detalhesTokens.map((t, idx) => (
                <span key={idx} 
                  title={`Confiança: ${(t.prob * 100).toFixed(1)}%`}
                  style={{ 
                  background: getConfidenceColor(t.prob), 
                  padding: '2px 5px', borderRadius: '4px', fontSize: '1rem',
                  color: 'white', textShadow: '1px 1px 2px rgba(0,0,0,0.8)',
                  cursor: 'help'
                }}>
                  {t.token.trim() === '' ? '␣' : t.token}
                </span>
              ))}
            </div>
          ) : (
            <div style={{ marginBottom: '1rem', fontSize: '0.85rem', color: '#94a3b8' }}>
              Nenhuma leitura gerada pelo modelo HTR para esta linha.
            </div>
          )}

          <label htmlFor="transcription">Sua Transcrição Definitiva</label>
          <textarea
            id="transcription"
            value={transcricaoAtual}
            onChange={handleTranscricaoChange}
            onKeyDown={handleTextareaKeyDown}
            placeholder="Digite o texto que você lê na imagem acima..."
            autoFocus
          />
        </div>
        <div className="action-buttons">
          <button className="btn-secondary" onClick={handlePrev} disabled={currentIndex === 0}>
            <ChevronLeft size={20} /> Anterior
          </button>
          {currentLinha.transcricao !== null ? (
            <button onClick={handleUndo} className="btn-secondary" style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.3)' }} disabled={saving}>
              Desfazer Confirmação
            </button>
          ) : (
            <button onClick={handleSaveBlank} className="btn-secondary" style={{ color: '#cbd5e1' }} disabled={saving}>
              Sem Texto (Vazio)
            </button>
          )}
          <button className="btn-primary" onClick={handleSaveAndNext} disabled={saving}>
            {saving ? '...' : <><>Salvar </><ChevronRight size={20} /></>}
          </button>
        </div>
        {currentLinha.transcricao && (
          <div style={{ marginTop: '1rem', color: 'var(--accent-green)', display: 'flex', alignItems: 'center', gap: '0.5rem', justifyContent: 'center' }}>
            <CheckCircle size={16} /> Status Atual: Salvo
          </div>
        )}
      </section>
    </main>
  );
}

// ─── App (Layout + Roteamento) ─────────────────────────────────────────────────
function App() {
  const location = useLocation();
  const [extractModalOpen, setExtractModalOpen] = useState(false);
  const [extractMode, setExtractMode] = useState('1');
  const [extractDate, setExtractDate] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractResult, setExtractResult] = useState(null);

  const handleExtract = async () => {
    setExtracting(true);
    setExtractResult(null);
    try {
      const res = await axios.post('/api/extrair-db', { mode: extractMode, date: extractDate });
      setExtractResult(res.data.message);
    } catch(e) {
      setExtractResult("Erro na extração:\n" + (e.response?.data?.error || e.message) + "\n" + (e.response?.data?.details || ''));
    }
    setExtracting(false);
  };

  return (
    <div className="app-container">
      <header className="header">
        <h1>HTR Transcriber</h1>
        <nav style={{ display: 'flex', gap: '0.5rem' }}>
          <Link
            to="/"
            style={{
              padding: '0.5rem 1rem',
              borderRadius: '8px',
              textDecoration: 'none',
              fontWeight: 600,
              fontSize: '0.9rem',
              background: location.pathname === '/' ? 'var(--brand-red)' : 'rgba(255,255,255,0.08)',
              color: 'white',
              border: '1px solid rgba(255,255,255,0.1)',
              transition: 'all 0.2s',
            }}
          >
            Transcriber
          </Link>
          <Link
            to="/upload"
            style={{
              padding: '0.5rem 1rem',
              borderRadius: '8px',
              textDecoration: 'none',
              fontWeight: 600,
              fontSize: '0.9rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem',
              background: location.pathname === '/upload' ? 'var(--brand-red)' : 'rgba(255,255,255,0.08)',
              color: 'white',
              border: '1px solid rgba(255,255,255,0.1)',
              transition: 'all 0.2s',
            }}
          >
            <Upload size={16} /> Processar YOLO
          </Link>
          <button
            onClick={() => { setExtractModalOpen(true); setExtractResult(null); }}
            style={{
              padding: '0.5rem 1rem',
              borderRadius: '8px',
              textDecoration: 'none',
              fontWeight: 600,
              fontSize: '0.9rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem',
              background: 'rgba(255,255,255,0.08)',
              color: 'white',
              border: '1px solid rgba(255,255,255,0.1)',
              cursor: 'pointer',
              transition: 'all 0.2s',
            }}
          >
            <Download size={16} /> Exportar
          </button>
        </nav>
      </header>

      {extractModalOpen && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.8)', zIndex: 100, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <div className="glass-panel" style={{ width: '90%', maxWidth: '500px', position: 'relative' }}>
            <h2 style={{ marginBottom: '1rem' }}>Configuração de Extração</h2>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.5rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                <input type="radio" name="mode" value="1" checked={extractMode === '1'} onChange={(e) => setExtractMode(e.target.value)} />
                Apenas NOVAS transcrições (não exportadas antes)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                <input type="radio" name="mode" value="2" checked={extractMode === '2'} onChange={(e) => setExtractMode(e.target.value)} />
                Extrair TUDO (ignorar histórico)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                <input type="radio" name="mode" value="3" checked={extractMode === '3'} onChange={(e) => setExtractMode(e.target.value)} />
                A partir de uma DATA específica
              </label>

              {extractMode === '3' && (
                <input 
                  type="date" 
                  value={extractDate} 
                  onChange={e => setExtractDate(e.target.value)} 
                  style={{ padding: '0.5rem', borderRadius: '4px', border: '1px solid #444', background: '#222', color: 'white' }}
                />
              )}
            </div>

            <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end' }}>
              <button className="btn-secondary" onClick={() => setExtractModalOpen(false)}>Fechar</button>
              <button className="btn-primary" onClick={handleExtract} disabled={extracting}>
                {extracting ? 'Extraindo...' : 'Iniciar Extração'}
              </button>
            </div>

            {extractResult && (
              <pre style={{ marginTop: '1rem', padding: '1rem', background: '#111', borderRadius: '4px', fontSize: '0.8rem', overflowX: 'auto', whiteSpace: 'pre-wrap' }}>
                {extractResult}
              </pre>
            )}
          </div>
        </div>
      )}

      <Routes>
        <Route path="/" element={<TranscriberPage />} />
        <Route
          path="/upload"
          element={
            <main className="main-content">
              <section className="glass-panel">
                <h2 style={{ marginBottom: '1.5rem' }}>Processar Imagens com YOLO</h2>
                <UploadPage />
              </section>
            </main>
          }
        />
      </Routes>
    </div>
  );
}

export default App;
