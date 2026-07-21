import React, { useState } from 'react';
import { Settings, HelpCircle, Code } from 'lucide-react';
import { templates } from '../utils/templates';

export default function CodeEditor({ onCodeChange, currentCode }) {
  const [template, setTemplate] = useState('aws_web_app');
  const [code, setCode] = useState(currentCode || templates.aws_web_app);

  const handleTemplateChange = (e) => {
    const selected = e.target.value;
    setTemplate(selected);
    if (templates[selected]) {
      setCode(templates[selected]);
      onCodeChange(templates[selected]);
    }
  };

  const handleApply = () => {
    onCodeChange(code);
  };

  const handleTextChange = (e) => {
    setCode(e.target.value);
  };

  return (
    <div className="w-full h-full flex flex-col bg-white border border-[#e6e6e6] rounded-lg overflow-hidden shadow-md">
      {/* Editor Header */}
      <div className="flex items-center justify-between px-4 py-3 bg-[#f6f5f4] border-b border-[#e6e6e6]">
        <div className="flex items-center gap-2">
          <Code className="w-4 h-4 text-[#0075de]" />
          <span className="text-xs font-bold text-[#0d0d0d] tracking-tight uppercase">Configuration Editor</span>
        </div>
        
        <div className="flex items-center gap-3">
          {/* Template Select (Notion utility styling) */}
          <select 
            value={template} 
            onChange={handleTemplateChange}
            className="bg-white border border-[#e6e6e6] text-[#31302e] text-[11px] px-2.5 py-1 rounded-md focus:outline-none focus:ring-1 focus:ring-[#0075de] cursor-pointer"
          >
            <option value="aws_web_app">AWS Web App</option>
            <option value="gcp_serverless">GCP Serverless</option>
            <option value="azure_aks">Azure AKS</option>
            <option value="custom">Blank Canvas</option>
          </select>

          {/* Compile Button (Notion Primary CTA style: Pill, Notion Blue) */}
          <button 
            onClick={handleApply}
            className="flex items-center gap-1 px-3.5 py-1 text-[11px] font-semibold text-white bg-[#0075de] hover:bg-[#005bab] active:transform active:scale-95 rounded-full shadow-sm transition-all cursor-pointer border-none"
            title="Compile configuration"
          >
            <Settings className="w-3 h-3 text-white" />
            Compile
          </button>
        </div>
      </div>

      {/* Editor Body */}
      <div className="flex-1 relative">
        <textarea
          value={code}
          onChange={handleTextChange}
          spellCheck="false"
          className="w-full h-full p-4 bg-white text-[#31302e] font-mono text-[12px] leading-relaxed resize-none border-none focus:outline-none focus:text-black"
          placeholder="# Paste your HCL code, DOT graph, or plan JSON here..."
        />
      </div>

      {/* Editor Footer */}
      <div className="px-4 py-2.5 bg-[#f6f5f4]/40 border-t border-[#e6e6e6] flex items-center justify-between text-[10px] text-[#615d59]">
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#1aae39]"></span>
          <span>Draft Saved</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[9px] text-[#a39e98]">
          <span>lines: {code.split('\n').length}</span>
          <span className="flex items-center gap-1 cursor-help" title="Supports HCL block structures, Implicit references (e.g., aws_vpc.main.id), depends_on parameters, Graphviz DOT output, and Terraform Plan JSONs.">
            <HelpCircle className="w-3 h-3 text-[#a39e98]" />
            Formats Info
          </span>
        </div>
      </div>
    </div>
  );
}
