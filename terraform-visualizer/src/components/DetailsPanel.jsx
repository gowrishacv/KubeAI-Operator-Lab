import React from 'react';
import { Box, ArrowUpRight, ArrowDownLeft, Terminal, Info } from 'lucide-react';

export default function DetailsPanel({ selectedNode, allNodes = [] }) {
  if (!selectedNode) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 bg-white border border-[#e6e6e6] rounded-lg text-center text-[#615d59] shadow-sm">
        <Info className="w-6 h-6 text-[#a39e98] mb-2" />
        <p className="text-xs font-semibold text-[#31302e]">No Resource Selected</p>
        <p className="text-[11px] text-[#a39e98] mt-1 max-w-[200px] leading-relaxed">
          Select any node in the graph diagram to inspect properties and dependency flows.
        </p>
      </div>
    );
  }

  const { address, type, name, provider, simState, raw, dependencies = [] } = selectedNode;

  // Find downstream resources (nodes that depend on this node)
  const dependents = allNodes
    .filter(n => n.data?.dependencies?.includes(address))
    .map(n => n.id);

  return (
    <div className="w-full h-full flex flex-col bg-white border border-[#e6e6e6] rounded-lg overflow-hidden shadow-sm">
      {/* Header */}
      <div className="px-4 py-3 bg-[#f6f5f4] border-b border-[#e6e6e6] flex items-center gap-2">
        <Box className="w-3.5 h-3.5 text-[#0075de]" />
        <span className="text-xs font-bold text-[#0d0d0d] truncate" title={address}>
          {address}
        </span>
      </div>

      {/* Details Container */}
      <div className="flex-1 p-4 overflow-y-auto space-y-4 scrollbar-thin text-xs text-[#31302e]">
        
        {/* Resource Meta Grid */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="p-2.5 rounded bg-[#f6f5f4] border border-[#e6e6e6]">
            <div className="text-[9px] text-[#a39e98] font-bold tracking-wider uppercase">PROVIDER</div>
            <div className="font-bold text-[#0d0d0d] capitalize mt-0.5">{provider}</div>
          </div>
          <div className="p-2.5 rounded bg-[#f6f5f4] border border-[#e6e6e6]">
            <div className="text-[9px] text-[#a39e98] font-bold tracking-wider uppercase">SIM STATE</div>
            <div className="font-bold text-[#0d0d0d] capitalize flex items-center gap-1 mt-0.5">
              <span className={`w-1.5 h-1.5 rounded-full ${
                simState === 'created' ? 'bg-[#1aae39]' :
                simState === 'creating' ? 'bg-[#dd5b00]' :
                simState === 'destroying' ? 'bg-[#ff64c8]' :
                simState === 'destroyed' ? 'bg-[#615d59]' :
                simState === 'failed' ? 'bg-[#c62828]' : 'bg-[#615d59]'
              }`}></span>
              {simState || 'pending'}
            </div>
          </div>
        </div>

        {/* Upstream Dependencies */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 text-[9px] text-[#a39e98] font-bold uppercase tracking-wider">
            <ArrowUpRight className="w-3 h-3 text-[#0075de]" />
            Depends On
          </div>
          {dependencies.length === 0 ? (
            <div className="text-[11px] text-[#615d59] italic px-2">None.</div>
          ) : (
            <div className="flex flex-col gap-1">
              {dependencies.map((dep, idx) => (
                <div key={idx} className="p-1.5 rounded bg-white border border-[#e6e6e6] font-mono text-[9px] text-[#0075de] truncate">
                  {dep}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Downstream Dependents */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 text-[9px] text-[#a39e98] font-bold uppercase tracking-wider">
            <ArrowDownLeft className="w-3 h-3 text-[#0075de]" />
            Required By
          </div>
          {dependents.length === 0 ? (
            <div className="text-[11px] text-[#615d59] italic px-2">None.</div>
          ) : (
            <div className="flex flex-col gap-1">
              {dependents.map((dep, idx) => (
                <div key={idx} className="p-1.5 rounded bg-white border border-[#e6e6e6] font-mono text-[9px] text-[#2a9d99] truncate">
                  {dep}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Notion Code Block for HCL */}
        <div className="space-y-1.5 pt-2">
          <div className="flex items-center gap-1 text-[9px] text-[#a39e98] font-bold uppercase tracking-wider">
            <Terminal className="w-3.5 h-3.5 text-[#0075de]" />
            HCL Definition
          </div>
          <pre className="p-3 bg-[#fafafa] border border-[#e6e6e6] rounded-md text-[10px] font-mono text-[#31302e] overflow-x-auto max-h-[160px] leading-relaxed scrollbar-thin">
            {raw}
          </pre>
        </div>

      </div>
    </div>
  );
}
