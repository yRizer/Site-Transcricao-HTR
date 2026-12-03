import React, { useRef, useEffect, useState } from 'react';
import { ZoomIn, ZoomOut, Maximize } from 'lucide-react';

export default function ZoomableImage({ src, alt, polygonCoordinates }) {
  const containerRef = useRef(null);
  const imageRef = useRef(null);

  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = useState(null);

  // Para dragging/pan
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

  // Limite fixo de zoom para evitar problemas
  const MIN_SCALE = 0.3;
  const MAX_SCALE = 5;

  // Lógica de centralização caso a gente repine
  const resetZoom = () => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Usando event listener nativo para podermos dar preventDefault no wheel (se necessário)
    // O React torna o onWheel "passive" desde a v17 se ligado via doc, mas em elementos podemos chamar preventDefault()
    const handleWheel = (e) => {
      e.preventDefault();

      let newScale = scale;
      const zoomValue = 0.1;

      // Matemática adaptada da lógica de scroll
      if (e.deltaY < 0) {
        newScale += zoomValue;
      } else {
        newScale -= zoomValue;
      }

      // Restringir max e min
      if (newScale >= MAX_SCALE) newScale = MAX_SCALE;
      if (newScale <= MIN_SCALE) newScale = MIN_SCALE;

      // Se a escala não mudar (já estava no máx ou min), sai fora
      if (newScale === scale) return;

      const rect = container.getBoundingClientRect();
      // Posição do ponteiro dentro do container
      const clientX = e.clientX - rect.left;
      const clientY = e.clientY - rect.top;

      // Em CSS Transform, se aplicarmos `transform-origin: 0 0`, a matemática é bem direta:
      // Queremos que o ponto na imagem que estava logo abaixo do mouse fique exatamente no mesmo lugar
      // Delta transform:
      const ratio = newScale / scale;

      const newX = clientX - (clientX - position.x) * ratio;
      const newY = clientY - (clientY - position.y) * ratio;

      setScale(newScale);
      setPosition({ x: newX, y: newY });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [scale, position]);

  const handlePointerDown = (e) => {
    // Apenas botões primários do mouse
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    setIsDragging(true);
    setDragStart({
      x: e.clientX - position.x,
      y: e.clientY - position.y,
    });
    // Capta o ponteiro para caso saia fora do container (muito comum em touch/pan)
    if (containerRef.current) {
      containerRef.current.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e) => {
    if (!isDragging) return;
    setPosition({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handlePointerUp = (e) => {
    setIsDragging(false);
    if (containerRef.current) {
      try {
        containerRef.current.releasePointerCapture(e.pointerId);
      } catch (ex) { }
    }
  };

  // Funções helper para botões manuais na HUD
  const zoomIn = () => {
    if (scale >= MAX_SCALE) return;
    const newScale = Math.min(scale + 0.5, MAX_SCALE);
    // centralizar o zoom (focar no meio)
    const rect = containerRef.current.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const ratio = newScale / scale;
    const newX = centerX - (centerX - position.x) * ratio;
    const newY = centerY - (centerY - position.y) * ratio;

    setScale(newScale);
    setPosition({ x: newX, y: newY });
  }

  const zoomOut = () => {
    if (scale <= MIN_SCALE) return;
    const newScale = Math.max(scale - 0.5, MIN_SCALE);
    const rect = containerRef.current.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const ratio = newScale / scale;
    const newX = centerX - (centerX - position.x) * ratio;
    const newY = centerY - (centerY - position.y) * ratio;

    setScale(newScale);
    setPosition({ x: newX, y: newY });
  }

  // Quando trocar a prop 'src' (avançar para próx. imagem), vamos resetar se quiser
  useEffect(() => {
    resetZoom();
  }, [src]);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        minHeight: '200px',
        overflow: 'hidden',
        position: 'relative',
        borderRadius: 'inherit',
        cursor: isDragging ? 'grabbing' : (scale > 1 ? 'grab' : 'default'),
        touchAction: 'none', // Evita pinch nativo e scroll nativo em mobile
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={resetZoom}
    >
      <div style={{ position: 'absolute', zIndex: 10, right: '10px', bottom: '10px', display: 'flex', gap: '0.5rem', background: 'rgba(0,0,0,0.5)', padding: '5px', borderRadius: '8px' }}>
        <button type="button" onPointerDown={(e) => { e.stopPropagation(); zoomOut(); }} style={{ padding: '5px', border: 'none', background: 'transparent', color: 'white', cursor: 'pointer' }}><ZoomOut size={18} /></button>
        <button type="button" onPointerDown={(e) => { e.stopPropagation(); resetZoom(); }} style={{ padding: '5px', border: 'none', background: 'transparent', color: 'white', cursor: 'pointer' }}><Maximize size={18} /></button>
        <button type="button" onPointerDown={(e) => { e.stopPropagation(); zoomIn(); }} style={{ padding: '5px', border: 'none', background: 'transparent', color: 'white', cursor: 'pointer' }}><ZoomIn size={18} /></button>
      </div>
      <div style={{
          width: '100%',
          height: '100%',
          transformOrigin: '0 0',
          transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
          transition: isDragging ? 'none' : 'transform 0.1s ease-out',
          position: 'relative'
      }}>
        <img
          ref={imageRef}
          src={src}
          alt={alt}
          draggable="false"
          onLoad={(e) => setNaturalSize({ w: e.target.naturalWidth, h: e.target.naturalHeight })}
          style={{
            display: 'block',
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            borderRadius: 'inherit',
            position: 'absolute',
            top: 0,
            left: 0
          }}
        />
        {naturalSize && polygonCoordinates && polygonCoordinates.length > 0 && (
          <svg 
            viewBox={`0 0 ${naturalSize.w} ${naturalSize.h}`} 
            preserveAspectRatio="xMidYMid meet"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none'
            }}
          >
            <polygon 
              points={polygonCoordinates.map(p => `${p[0]},${p[1]}`).join(' ')} 
              fill="rgba(239, 68, 68, 0.3)" 
              stroke="rgba(239, 68, 68, 0.8)" 
              strokeWidth="4" 
            />
          </svg>
        )}
      </div>
    </div>
  );
}
