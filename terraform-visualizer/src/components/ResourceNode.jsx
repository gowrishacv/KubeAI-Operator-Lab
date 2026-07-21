import React, { memo } from 'react';
import { Handle, Position } from 'reactflow';
import { Cloud, Server, Database, Box, Compass, Check, AlertTriangle, RefreshCw } from 'lucide-react';

// Sticker colors mapping
const getProviderSticker = (provider) => {
  switch (provider?.toLowerCase()) {
    case 'aws':
      return {
        borderTop: '4px solid #62aef0', // Sticker Sky
        icon: <Cloud className="w-4 h-4 text-[#0075de]" />
      };
    case 'gcp':
    case 'google':
      return {
        borderTop: '4px solid #d6b6f6', // Sticker Purple
        icon: <Compass className="w-4 h-4 text-[#391c57]" />
      };
    case 'azure':
    case 'azurerm':
      return {
        borderTop: '4px solid #2a9d99', // Sticker Teal
        icon: <Database className="w-4 h-4 text-[#2a9d99]" />
      };
    case 'kubernetes':
    case 'k8s':
    case 'helm':
      return {
        borderTop: '4px solid #1aae39', // Sticker Green
        icon: <Server className="w-4 h-4 text-[#1aae39]" />
      };
    default:
      return {
        borderTop: '4px solid #dd5b00', // Sticker Orange
        icon: <Box className="w-4 h-4 text-[#dd5b00]" />
      };
  }
};

// Notion tag/badge styling mapping
const getStatusBadge = (simState) => {
  switch (simState) {
    case 'creating':
      return (
        <span className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-[#faedd8] text-[#b35900]">
          <RefreshCw className="w-2.5 h-2.5 animate-spin" />
          Creating
        </span>
      );
    case 'created':
      return (
        <span className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-[#e8f5e9] text-[#1b5e20]">
          <Check className="w-2.5 h-2.5" />
          Created
        </span>
      );
    case 'destroying':
      return (
        <span className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-[#ffebee] text-[#c62828]">
          <RefreshCw className="w-2.5 h-2.5 animate-spin" />
          Destroying
        </span>
      );
    case 'destroyed':
      return (
        <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-[#f1f1f0] text-[#a39e98]">
          Destroyed
        </span>
      );
    case 'failed':
      return (
        <span className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-[#ffebee] text-[#c62828]">
          <AlertTriangle className="w-2.5 h-2.5" />
          Failed
        </span>
      );
    case 'pending':
    default:
      return (
        <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-[#f1f1f0] text-[#615d59]">
          Pending
        </span>
      );
  }
};

const ResourceNode = ({ data, selected }) => {
  const { address, type, name, provider, simState = 'pending', isData = false } = data;
  const sticker = getProviderSticker(provider);
  const badge = getStatusBadge(simState);

  // Apply visual opacity/fading for destroyed resources
  const isDestroyed = simState === 'destroyed';

  return (
    <div
      style={{ borderTop: sticker.borderTop }}
      className={`relative px-4 py-3.5 rounded-xl border border-[#e6e6e6] bg-white text-black transition-all duration-200 min-w-[210px] shadow-sm ${
        selected ? 'ring-[1.5px] ring-[#0075de] border-transparent shadow-md' : 'hover:shadow-md'
      } ${isDestroyed ? 'opacity-40' : ''}`}
    >
      {/* Handles */}
      <Handle
        type="target"
        position={Position.Left}
        style={{ left: -4, background: '#a39e98', border: '1px solid #ffffff', width: 6, height: 6 }}
      />
      <Handle
        type="source"
        position={Position.Right}
        style={{ right: -4, background: '#a39e98', border: '1px solid #ffffff', width: 6, height: 6 }}
      />

      {/* Node Content */}
      <div className="flex items-start gap-2.5">
        <div className="p-1.5 rounded-md bg-[#f6f5f4] flex items-center justify-center shrink-0">
          {sticker.icon}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[10px] text-[#615d59] font-mono tracking-tight truncate" title={type}>
            {isData ? `data.${type}` : type}
          </div>
          <div className={`text-xs font-semibold text-[#0d0d0d] truncate ${isDestroyed ? 'line-through text-[#a39e98]' : ''}`} title={name}>
            {name}
          </div>
        </div>
      </div>

      {/* Footer Meta Row */}
      <div className="flex items-center justify-between mt-3 pt-2 border-t border-[#f6f5f4]">
        <span className="text-[9px] text-[#a39e98] font-mono tracking-wider font-semibold uppercase">
          {provider}
        </span>
        {badge}
      </div>
    </div>
  );
};

export default memo(ResourceNode);
