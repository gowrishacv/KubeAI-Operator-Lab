import React, { useEffect, useRef } from 'react';
import { Terminal, Trash2 } from 'lucide-react';

export default function TerminalLogs({ logs, onClear }) {
  const terminalEndRef = useRef(null);

  // Auto scroll to the bottom of the logs on update
  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  return (
    <div className="w-full h-full flex flex-col bg-[#fafafa] border border-[#e6e6e6] rounded-lg overflow-hidden shadow-sm font-mono">
      {/* Terminal Header */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-[#f6f5f4] border-b border-[#e6e6e6]">
        <div className="flex items-center gap-2">
          <Terminal className="w-3.5 h-3.5 text-[#0075de]" />
          <span className="text-[11px] font-bold text-[#0d0d0d] tracking-tight uppercase">Simulation Console</span>
        </div>
        
        <button 
          onClick={onClear}
          className="p-1 rounded text-[#a39e98] hover:text-[#c62828] hover:bg-[#e6e6e6]/40 transition-all cursor-pointer border-none bg-transparent"
          title="Clear console logs"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Terminal Output */}
      <div className="flex-1 p-4 overflow-y-auto max-h-[180px] md:max-h-none text-[11px] leading-relaxed space-y-1.5 scrollbar-thin text-[#31302e]">
        {logs.length === 0 ? (
          <div className="text-[#a39e98] italic">Console ready. Play the simulation to stream logs...</div>
        ) : (
          logs.map((log, idx) => {
            let textColor = 'text-[#31302e]';
            if (log.includes('🛑 Error') || log.includes('failed') || log.includes('Error:')) {
              textColor = 'text-[#c62828] font-semibold';
            } else if (log.includes('complete') || log.includes('complete!')) {
              textColor = 'text-[#1b5e20]'; // green success
            } else if (log.includes('Creating') || log.includes('Destroying')) {
              textColor = 'text-[#0075de]'; // notion blue action
            } else if (log.includes('[Compiler]') || log.includes('[System]')) {
              textColor = 'text-[#615d59] font-medium'; // stone gray system
            }

            return (
              <div key={idx} className={`${textColor} transition-all duration-100`}>
                {log}
              </div>
            );
          })
        )}
        <div ref={terminalEndRef} />
      </div>
    </div>
  );
}
