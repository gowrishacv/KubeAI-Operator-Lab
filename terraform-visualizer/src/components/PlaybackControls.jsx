import React from 'react';
import { Play, Pause, SkipForward, RotateCcw, Trash2, ShieldCheck, Zap } from 'lucide-react';

export default function PlaybackControls({
  isPlaying,
  onPlayPause,
  onStepForward,
  onReset,
  speed,
  onSpeedChange,
  mode, // 'apply' or 'destroy'
  onModeToggle,
  currentStep,
  totalSteps,
  activeLayerNodes = []
}) {
  const percentage = totalSteps > 0 ? Math.round((currentStep / totalSteps) * 100) : 0;

  return (
    <div className="w-full bg-white border border-[#e6e6e6] rounded-lg p-4 shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
      {/* Simulation Controls (Notion utility buttons: rounded-md) */}
      <div className="flex items-center gap-2">
        <button
          onClick={onPlayPause}
          disabled={totalSteps === 0 || currentStep >= totalSteps}
          className={`p-2.5 rounded-md border border-[#e6e6e6] transition-all flex items-center justify-center cursor-pointer shadow-sm ${
            isPlaying
              ? 'bg-[#f6f5f4] text-[#0075de]'
              : 'bg-white text-[#31302e] hover:bg-[#f6f5f4] active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed'
          }`}
          title={isPlaying ? 'Pause simulation' : 'Play simulation'}
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
        </button>

        <button
          onClick={onStepForward}
          disabled={isPlaying || totalSteps === 0 || currentStep >= totalSteps}
          className="p-2.5 rounded-md bg-white border border-[#e6e6e6] text-[#31302e] hover:bg-[#f6f5f4] active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer shadow-sm"
          title="Step forward one layer"
        >
          <SkipForward className="w-4 h-4" />
        </button>

        <button
          onClick={onReset}
          className="p-2.5 rounded-md bg-white border border-[#e6e6e6] text-[#31302e] hover:text-[#dd5b00] hover:border-[#faedd8] hover:bg-[#faedd8]/30 active:scale-95 transition-all cursor-pointer shadow-sm"
          title="Reset simulation"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
      </div>

      {/* Progress & Speed Slider */}
      <div className="flex-1 w-full max-w-md flex flex-col gap-1.5 mx-2">
        <div className="flex items-center justify-between text-[11px] text-[#615d59] font-mono">
          <span className="flex items-center gap-1.5 font-semibold">
            {mode === 'apply' ? (
              <ShieldCheck className="w-3.5 h-3.5 text-[#1aae39]" />
            ) : (
              <Trash2 className="w-3.5 h-3.5 text-[#ff64c8]" />
            )}
            Status: {currentStep} of {totalSteps} layers ({percentage}%)
          </span>
          <span className="text-[10px] text-[#a39e98] max-w-[200px] truncate" title={activeLayerNodes.join(', ')}>
            {activeLayerNodes.length > 0 ? `Active: ${activeLayerNodes.length} node(s)` : 'Idle'}
          </span>
        </div>

        {/* Progress bar container (Notion-like gray line + solid blue indicator) */}
        <div className="w-full h-2 bg-[#f6f5f4] rounded-full overflow-hidden border border-[#e6e6e6]">
          <div
            className={`h-full transition-all duration-300 ${
              mode === 'apply' ? 'bg-[#0075de]' : 'bg-[#ff64c8]'
            }`}
            style={{ width: `${percentage}%` }}
          />
        </div>
      </div>

      {/* Configurations: Speed & Mode */}
      <div className="flex items-center gap-3 w-full md:w-auto justify-end">
        {/* Speed Controls (Notion sub-tabs layout) */}
        <div className="flex items-center gap-0.5 bg-[#f6f5f4] border border-[#e6e6e6] p-0.5 rounded-md">
          {[0.5, 1, 2, 5].map((s) => (
            <button
              key={s}
              onClick={() => onSpeedChange(s)}
              className={`px-2 py-1 text-[10px] font-semibold rounded cursor-pointer transition-all border-none ${
                speed === s
                  ? 'bg-white text-[#0075de] shadow-sm font-bold'
                  : 'text-[#615d59] hover:text-[#31302e] bg-transparent'
              }`}
            >
              {s}x
            </button>
          ))}
        </div>

        {/* Apply vs Destroy Mode Toggle */}
        <button
          onClick={onModeToggle}
          disabled={isPlaying}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold border transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            mode === 'apply'
              ? 'bg-[#e8f5e9] text-[#1b5e20] border-[#e6e6e6] hover:bg-[#e8f5e9]/80'
              : 'bg-[#ffebee] text-[#c62828] border-[#e6e6e6] hover:bg-[#ffebee]/80'
          }`}
          title="Toggle simulation mode"
        >
          <Zap className="w-3.5 h-3.5" />
          {mode === 'apply' ? 'Apply Mode' : 'Destroy Mode'}
        </button>
      </div>
    </div>
  );
}
