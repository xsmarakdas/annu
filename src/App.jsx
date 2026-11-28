import { useCallback, useEffect, useRef, useState } from 'react';
import { processPortraitToAscii } from './engine/asciiProcessor.js';
import { PortraitScene } from './engine/PortraitScene.js';

export default function App() {
  const stageRef = useRef(null);
  const sceneRef = useRef(null);

  const [phase, setPhase] = useState('loading'); // 'loading' | 'assembling' | 'revealed'
  const [isPaused, setIsPaused] = useState(false);
  const [densityPct, setDensityPct] = useState(100);
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    let active = true;
    let revealTimer = null;
    const container = stageRef.current;
    if (!container) return undefined;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isSmallViewport = window.innerWidth < 768;
    const targetCols = isSmallViewport ? 94 : 122;

    const fontsReady = document.fonts?.ready
      ? Promise.race([
          document.fonts.ready,
          new Promise((resolve) => window.setTimeout(resolve, 650)),
        ])
      : Promise.resolve();

    Promise.all([
      processPortraitToAscii({
        imageSrc: '/her-portrait.jpg',
        maskSrc: '/her-mask.png',
        targetCols,
      }),
      fontsReady,
    ])
      .then(([portraitData]) => {
        if (!active || !stageRef.current) return;

        const scene = new PortraitScene(stageRef.current, portraitData, {
          reducedMotion: motionQuery.matches,
          onDensityChange: (density) => {
            if (active) {
              setDensityPct(Math.round(density * 100));
            }
          },
          onReady: () => {
            if (!active) return;
            setPhase('assembling');
            const revealDelay = motionQuery.matches ? 200 : 1950;
            revealTimer = window.setTimeout(() => {
              if (active) setPhase('revealed');
            }, revealDelay);
          },
        });

        sceneRef.current = scene;
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err?.message || 'Unable to load portrait.');
        }
      });

    const handleMotionChange = (event) => {
      if (sceneRef.current) {
        sceneRef.current.reducedMotion = event.matches;
      }
    };
    motionQuery.addEventListener('change', handleMotionChange);

    return () => {
      active = false;
      if (revealTimer !== null) {
        window.clearTimeout(revealTimer);
      }
      motionQuery.removeEventListener('change', handleMotionChange);
      if (sceneRef.current) {
        sceneRef.current.dispose();
        sceneRef.current = null;
      }
    };
  }, []);

  const handleReset = useCallback(() => {
    if (sceneRef.current) {
      sceneRef.current.resetPortrait();
      if (isPaused) {
        sceneRef.current.setPaused(false);
        setIsPaused(false);
      }
    }
  }, [isPaused]);

  const handleTogglePause = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      if (sceneRef.current) {
        sceneRef.current.setPaused(next);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'r' || e.key === 'R') {
        handleReset();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleReset]);

  const isRevealed = phase === 'revealed';
  const isVeilHidden = phase !== 'loading';

  return (
    <div className="experience-root">
      <div
        ref={stageRef}
        className="canvas-stage"
        role="img"
        aria-label="Interactive ASCII particle portrait of a smiling young woman resting her cheek gently on her hand, with dark hair swept over her shoulder"
      />

      <div className="vignette-overlay" aria-hidden="true" />
      <div className="film-grain" aria-hidden="true" />

      <div className={`intro-veil ${isVeilHidden ? 'intro-veil--hidden' : ''}`} aria-hidden={isVeilHidden}>
        <div className="intro-loader">
          <span className="intro-pulse" />
          <p className="intro-label">{errorMsg ? errorMsg : 'A DIGITAL PORTRAIT'}</p>
        </div>
      </div>

      <div className="hud-layer">
        <header className={`hud-top ${isRevealed ? 'hud-top--visible' : ''}`}>
          <p className="eyebrow-title">A DIGITAL PORTRAIT</p>
        </header>

        <main className="hud-middle">
          <div className={`editorial-block ${isRevealed ? 'editorial-block--visible' : ''}`}>
            <h1 className="main-statement">Some faces deserve to exist beyond pixels.</h1>
            <p className="sub-statement">Every character tells a story.</p>
          </div>
        </main>

        <footer className={`hud-bottom ${isRevealed ? 'hud-bottom--visible' : ''}`}>
          <span className="hud-bottom-spacer" aria-hidden="true" />
          <p className="interaction-hint">Move your cursor. Watch her come alive.</p>

          <div className="hud-actions">
            <span className="visually-hidden" aria-live="polite">
              ASCII density {densityPct}%
            </span>

            <button
              type="button"
              className="icon-btn"
              onClick={handleTogglePause}
              aria-label={isPaused ? 'Resume particle motion' : 'Pause particle motion'}
            >
              {isPaused ? (
                <svg className="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <polygon points="7 5 19 12 7 19 7 5" fill="currentColor" stroke="none" />
                </svg>
              ) : (
                <svg className="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <line x1="8" y1="5" x2="8" y2="19" />
                  <line x1="16" y1="5" x2="16" y2="19" />
                </svg>
              )}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={handleReset}
              aria-label="Reset portrait"
            >
              <svg
                className="icon-svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
