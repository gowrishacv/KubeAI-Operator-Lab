import React, { useState, useEffect, useCallback, useMemo } from 'react';
import GraphCanvas from './components/GraphCanvas';
import CodeEditor from './components/CodeEditor';
import PlaybackControls from './components/PlaybackControls';
import TerminalLogs from './components/TerminalLogs';
import DetailsPanel from './components/DetailsPanel';
import { parseTerraformInput } from './utils/hclParser';
import { layoutNodes, computeTopologicalLayers, generateMockLog } from './utils/simulator';
import { templates } from './utils/templates';
import { ShieldAlert, Cpu, GitFork } from 'lucide-react';

export default function App() {
  const [code, setCode] = useState(templates.aws_web_app);
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [layers, setLayers] = useState([]);
  const [cycleDetails, setCycleDetails] = useState(null);

  // Simulation state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState(0); // number of layers processed
  const [speed, setSpeed] = useState(1); // multiplier
  const [mode, setMode] = useState('apply'); // 'apply' or 'destroy'
  const [logs, setLogs] = useState([]);
  const [nodeStateMap, setNodeStateMap] = useState({}); // nodeId -> status
  const [selectedNodeData, setSelectedNodeData] = useState(null);

  // Helper to append a single log line
  const addLog = (message) => {
    setLogs((prev) => [...prev, message]);
  };

  // Compile code into graph representation
  const compileGraph = useCallback((sourceCode) => {
    setIsPlaying(false);
    setSelectedNodeData(null);
    setLogs([]);
    
    addLog('[Compiler] Parsing configuration...');
    const parsed = parseTerraformInput(sourceCode);
    
    if (parsed.nodes.length === 0) {
      setNodes([]);
      setEdges([]);
      setLayers([]);
      setCycleDetails(null);
      addLog('[Compiler] ⚠️ No resources found in configuration.');
      return;
    }

    addLog(`[Compiler] Found ${parsed.nodes.length} resource(s) and ${parsed.edges.length} dependency link(s).`);

    // Verify cycles
    const topoResult = computeTopologicalLayers(parsed.nodes, parsed.edges);
    if (topoResult.hasCycle) {
      setCycleDetails(topoResult);
      addLog('[Compiler] 🛑 Error: Circular dependencies detected in configuration!');
      topoResult.cycleNodes.forEach(nodeId => {
        addLog(`  -> Dependency loop includes: ${nodeId}`);
      });
      // Layout anyway using fallback simple coordinates
      const fallbackNodes = layoutNodes(parsed.nodes, parsed.edges);
      setNodes(fallbackNodes);
      setEdges(parsed.edges);
      setLayers([]);
      return;
    }

    setCycleDetails(null);
    const orderedLayers = topoResult.layers;
    setLayers(orderedLayers);
    addLog(`[Compiler] Graph layered successfully. Execution height: ${orderedLayers.length} layers.`);

    // Perform Layout
    const positionedNodes = layoutNodes(parsed.nodes, parsed.edges);
    setNodes(positionedNodes);
    setEdges(parsed.edges);

    // Reset simulation state maps
    const initialStateMap = {};
    positionedNodes.forEach((node) => {
      initialStateMap[node.id] = mode === 'apply' ? 'pending' : 'created';
    });
    setNodeStateMap(initialStateMap);
    setCurrentStep(0);
    addLog('[Compiler] Done. Graph layout complete.');
  }, [mode]);

  // Compile on mount
  useEffect(() => {
    compileGraph(code);
  }, []);

  // Update nodes with their current simulation state before rendering
  const mappedNodes = useMemo(() => {
    return nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        simState: nodeStateMap[node.id] || (mode === 'apply' ? 'pending' : 'created')
      }
    }));
  }, [nodes, nodeStateMap, mode]);

  // Sync selected node details when its status changes
  const selectedNode = useMemo(() => {
    if (!selectedNodeData) return null;
    const currentMapped = mappedNodes.find(n => n.id === selectedNodeData.address);
    return currentMapped ? currentMapped.data : null;
  }, [selectedNodeData, mappedNodes]);

  // Core simulation step function
  const runSimulationTick = useCallback(() => {
    if (layers.length === 0) {
      setIsPlaying(false);
      return;
    }

    if (mode === 'apply') {
      if (currentStep >= layers.length) {
        setIsPlaying(false);
        return;
      }

      const activeLayer = layers[currentStep];
      const firstNodeId = activeLayer[0];
      const isCreatingState = nodeStateMap[firstNodeId] === 'creating';

      if (!isCreatingState) {
        // Step A: Move layer nodes to 'creating' state
        setNodeStateMap((prev) => {
          const next = { ...prev };
          activeLayer.forEach((id) => {
            next[id] = 'creating';
          });
          return next;
        });

        const newLogs = activeLayer.map((id) => {
          const node = nodes.find(n => n.id === id);
          return generateMockLog(id, node?.data?.type, 'Creating', 'apply');
        }).filter(Boolean);
        setLogs((prev) => [...prev, ...newLogs]);

      } else {
        // Step B: Move layer nodes to 'created' state, and advance to next layer step
        setNodeStateMap((prev) => {
          const next = { ...prev };
          activeLayer.forEach((id) => {
            next[id] = 'created';
          });
          return next;
        });

        const newLogs = activeLayer.map((id) => {
          const node = nodes.find(n => n.id === id);
          return generateMockLog(id, node?.data?.type, 'Created', 'apply');
        }).filter(Boolean);
        setLogs((prev) => [...prev, ...newLogs]);
        
        const nextStep = currentStep + 1;
        setCurrentStep(nextStep);

        if (nextStep >= layers.length) {
          setIsPlaying(false);
          setTimeout(() => {
            addLog(`[System] Apply complete! Resources: ${nodes.length} added, 0 changed, 0 destroyed.`);
          }, 500);
        }
      }
    } else {
      // Destroy Mode: go in reverse layer order
      const targetLayerIndex = layers.length - 1 - currentStep;
      if (targetLayerIndex < 0) {
        setIsPlaying(false);
        return;
      }

      const activeLayer = layers[targetLayerIndex];
      const firstNodeId = activeLayer[0];
      const isDestroyingState = nodeStateMap[firstNodeId] === 'destroying';

      if (!isDestroyingState) {
        // Step A: Move layer nodes to 'destroying' state
        setNodeStateMap((prev) => {
          const next = { ...prev };
          activeLayer.forEach((id) => {
            next[id] = 'destroying';
          });
          return next;
        });

        const newLogs = activeLayer.map((id) => {
          const node = nodes.find(n => n.id === id);
          return generateMockLog(id, node?.data?.type, 'Destroying', 'destroy');
        }).filter(Boolean);
        setLogs((prev) => [...prev, ...newLogs]);

      } else {
        // Step B: Move layer nodes to 'destroyed' state, and advance layer step
        setNodeStateMap((prev) => {
          const next = { ...prev };
          activeLayer.forEach((id) => {
            next[id] = 'destroyed';
          });
          return next;
        });

        const newLogs = activeLayer.map((id) => {
          const node = nodes.find(n => n.id === id);
          return generateMockLog(id, node?.data?.type, 'Destroyed', 'destroy');
        }).filter(Boolean);
        setLogs((prev) => [...prev, ...newLogs]);
        
        const nextStep = currentStep + 1;
        setCurrentStep(nextStep);

        if (nextStep >= layers.length) {
          setIsPlaying(false);
          setTimeout(() => {
            addLog(`[System] Destroy complete! Resources: ${nodes.length} destroyed.`);
          }, 500);
        }
      }
    }
  }, [layers, currentStep, nodeStateMap, nodes, mode]);

  // Simulation Loop Timer Hook
  useEffect(() => {
    if (!isPlaying) return;

    const intervalTime = 1600 / speed;
    const timer = setInterval(() => {
      runSimulationTick();
    }, intervalTime);

    return () => clearInterval(timer);
  }, [isPlaying, runSimulationTick, speed]);

  const handlePlayPause = () => {
    if (isPlaying) {
      setIsPlaying(false);
      addLog('[System] Simulation paused.');
    } else {
      if (currentStep >= layers.length) {
        handleReset();
      }
      setIsPlaying(true);
      addLog(`[System] Starting simulation in ${mode.toUpperCase()} mode...`);
    }
  };

  const handleStepForward = () => {
    addLog('[System] Single-stepping execution.');
    runSimulationTick();
  };

  const handleReset = () => {
    setIsPlaying(false);
    setCurrentStep(0);
    const resetMap = {};
    nodes.forEach((node) => {
      resetMap[node.id] = mode === 'apply' ? 'pending' : 'created';
    });
    setNodeStateMap(resetMap);
    setLogs([]);
    addLog(`[System] Reset simulation states. Mode: ${mode.toUpperCase()}`);
  };

  const handleModeToggle = () => {
    setIsPlaying(false);
    const nextMode = mode === 'apply' ? 'destroy' : 'apply';
    setMode(nextMode);
    
    // Reset all nodes states based on the new mode
    const resetMap = {};
    nodes.forEach((node) => {
      resetMap[node.id] = nextMode === 'apply' ? 'pending' : 'created';
    });
    setNodeStateMap(resetMap);
    setCurrentStep(0);
    setLogs([]);
    addLog(`[System] Switched mode to ${nextMode.toUpperCase()}`);
  };

  const handleCodeChange = (newCode) => {
    setCode(newCode);
    compileGraph(newCode);
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-[#f6f5f4] text-[#0d0d0d] overflow-hidden">
      {/* Top Navigation (Notion sticky nav-bar style) */}
      <header className="flex items-center justify-between px-6 py-4.5 bg-white border-b border-[#e6e6e6] z-10 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-600/10 border border-indigo-500/20 rounded-md">
            <GitFork className="w-5 h-5 text-[#0075de]" />
          </div>
          <div>
            <h1 className="text-md font-bold tracking-tight text-black flex items-center gap-2">
              Terraform Graph Visualizer
              <span className="px-2 py-0.5 text-[9px] font-semibold text-[#0075de] bg-[#0075de]/10 border border-[#0075de]/20 rounded-full">
                Notion Theme
              </span>
            </h1>
            <p className="text-[10px] text-[#615d59]">Interactive data structure & execution simulation player</p>
          </div>
        </div>

        {/* Info stats (Notion badge-pill style) */}
        <div className="flex items-center gap-3 text-xs text-[#31302e]">
          <div className="flex items-center gap-1 px-2.5 py-1 bg-white border border-[#e6e6e6] rounded-full shadow-sm">
            <Cpu className="w-3.5 h-3.5 text-[#0075de]" />
            <span>Nodes: <strong className="text-black font-semibold">{nodes.length}</strong></span>
          </div>
          <div className="flex items-center gap-1 px-2.5 py-1 bg-white border border-[#e6e6e6] rounded-full shadow-sm">
            <GitFork className="w-3.5 h-3.5 text-[#1aae39]" />
            <span>Links: <strong className="text-black font-semibold">{edges.length}</strong></span>
          </div>
          {cycleDetails && (
            <div className="flex items-center gap-1 px-2.5 py-1 bg-[#ffebee] border border-[#ffebee] rounded-full text-[#c62828] font-semibold animate-pulse shadow-sm">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Cycle Detected!</span>
            </div>
          )}
        </div>
      </header>

      {/* Main Workspace Dashboard */}
      <main className="flex-1 flex overflow-hidden p-4 gap-4 bg-[#f6f5f4]">
        
        {/* Left Column: Code Editor + Mock Terminal Logs */}
        <div className="w-1/3 flex flex-col gap-4 min-w-[340px] shrink-0">
          <div className="flex-1 min-h-[300px]">
            <CodeEditor onCodeChange={handleCodeChange} currentCode={code} />
          </div>
          <div className="h-[200px]">
            <TerminalLogs logs={logs} onClear={() => setLogs([])} />
          </div>
        </div>

        {/* Center Column: Interactive Graph Visualizer & Controls */}
        <div className="flex-1 flex flex-col gap-4 overflow-hidden">
          <div className="flex-1 relative">
            <GraphCanvas 
              nodes={mappedNodes} 
              edges={edges} 
              onSelectNode={setSelectedNodeData} 
            />
          </div>
          <div className="shrink-0">
            <PlaybackControls
              isPlaying={isPlaying}
              onPlayPause={handlePlayPause}
              onStepForward={handleStepForward}
              onReset={handleReset}
              speed={speed}
              onSpeedChange={setSpeed}
              mode={mode}
              onModeToggle={handleModeToggle}
              currentStep={currentStep}
              totalSteps={layers.length}
              activeLayerNodes={layers[currentStep] || []}
            />
          </div>
        </div>

        {/* Right Column: Detailed Resource Inspector Panel */}
        <div className="w-[300px] shrink-0">
          <DetailsPanel 
            selectedNode={selectedNode} 
            allNodes={mappedNodes} 
          />
        </div>

      </main>
    </div>
  );
}
