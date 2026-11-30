import { useEffect, useState } from 'react';

export default function GodLevelLoader() {
  const [textIndex, setTextIndex] = useState(0);
  const loadingTexts = [
    "Establishing secure connection...",
    "Routing global freight...",
    "Authenticating dispatcher...",
    "Syncing real-time ledgers...",
    "Loading UweGrow CRM...",
    "Launching workspace..."
  ];

  useEffect(() => {
    const interval = setInterval(() => {
      setTextIndex(prev => (prev + 1) % loadingTexts.length);
    }, 500);
    return () => clearInterval(interval);
  }, [loadingTexts.length]);

  return (
    <div className="fixed inset-0 bg-[#090e17] z-[9999] flex flex-col items-center justify-center overflow-hidden">
      <style>{`
        @keyframes floatCargo {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-8px); }
        }
        .cargo-cube {
          animation: floatCargo 3s ease-in-out infinite;
          transform-origin: center;
        }
        @keyframes scanLaser {
          0%, 100% { transform: translateY(-15px); opacity: 0; }
          10%, 90% { opacity: 1; }
          50% { transform: translateY(15px); }
        }
        .scanner-laser {
          animation: scanLaser 2s linear infinite;
        }
        @keyframes travelRoute {
          0% { stroke-dashoffset: 600; }
          100% { stroke-dashoffset: 0; }
        }
        .freight-dash {
          stroke-dasharray: 40 560;
          animation: travelRoute 4s linear infinite;
        }
        .route-1 { animation-duration: 3s; stroke-dasharray: 60 540; }
        .route-2 { animation-duration: 4.5s; animation-direction: reverse; stroke-dasharray: 50 550; }
        @keyframes radarPulse {
          0% { transform: scale(0.5); opacity: 0.8; }
          100% { transform: scale(2.5); opacity: 0; }
        }
        .radar-pulse {
          animation: radarPulse 3s cubic-bezier(0.1, 0.5, 0.9, 0.1) infinite;
          transform-origin: center;
          color: #38bdf8;
        }
        .pulse-delayed { animation-delay: 1.5s; }
        .glow-text { text-shadow: 0 2px 15px rgba(56, 189, 248, 0.5); }
        @keyframes loading-bar {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
        .animate-loading-bar {
          animation: loading-bar 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
        }
      `}</style>
      
      <div className="mb-12 relative flex items-center justify-center w-64 h-64">
        <div className="absolute inset-0 bg-blue-500/10 blur-[50px] rounded-full animate-pulse" />
        <svg className="w-full h-full relative z-10" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">
          <circle className="radar-pulse" cx="100" cy="100" r="40" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle className="radar-pulse pulse-delayed" cx="100" cy="100" r="40" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <g className="transit-routes">
            <ellipse cx="100" cy="100" rx="80" ry="25" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="2" transform="rotate(30 100 100)" />
            <ellipse className="freight-dash route-1" cx="100" cy="100" rx="80" ry="25" fill="none" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" transform="rotate(30 100 100)" />
            <ellipse cx="100" cy="100" rx="70" ry="20" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="2" transform="rotate(-45 100 100)" />
            <ellipse className="freight-dash route-2" cx="100" cy="100" rx="70" ry="20" fill="none" stroke="#818cf8" strokeWidth="3" strokeLinecap="round" transform="rotate(-45 100 100)" />
          </g>
          <g className="cargo-cube" strokeWidth="1.5" strokeLinejoin="round">
            <polygon points="100,75 125,87.5 100,100 75,87.5" fill="#1e3a8a" stroke="#60a5fa" />
            <polygon points="75,87.5 100,100 100,125 75,112.5" fill="#172554" stroke="#60a5fa" />
            <polygon points="100,100 125,87.5 125,112.5 100,125" fill="#1e40af" stroke="#60a5fa" />
            <line className="scanner-laser" x1="65" y1="100" x2="135" y2="100" stroke="#22d3ee" strokeWidth="2" filter="drop-shadow(0 0 4px #22d3ee)" />
          </g>
        </svg>
      </div>

      <div className="flex flex-col items-center z-20 space-y-6">
        <h1 className="text-4xl md:text-5xl font-black text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-500 tracking-tighter uppercase glow-text">
          UweGrow
        </h1>
        <div className="w-72 h-1 bg-white/5 rounded-full overflow-hidden relative shadow-sm border border-white/5">
          <div className="absolute top-0 left-0 h-full bg-gradient-to-r from-cyan-500 via-blue-500 to-cyan-500 w-full animate-loading-bar" />
        </div>
        <div className="h-6 flex items-center justify-center">
          <p className="text-[11px] font-mono text-cyan-400/80 tracking-[0.2em] uppercase animate-pulse">
            {loadingTexts[textIndex]}
          </p>
        </div>
      </div>
      <div className="absolute inset-0 shadow-[inset_0_0_150px_rgba(0,0,0,0.8)] pointer-events-none z-10" />
    </div>
  );
}
