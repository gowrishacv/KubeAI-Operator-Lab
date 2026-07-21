import React, { useEffect, useMemo } from 'react';
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  MarkerType
} from 'reactflow';
import 'reactflow/dist/style.css';
import ResourceNode from './ResourceNode';

const nodeTypes = {
  resourceNode: ResourceNode
};

export default function GraphCanvas({ nodes: initialNodes, edges: initialEdges, onSelectNode }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  // Sync state from props (needed for simulation updates)
  useEffect(() => {
    setNodes(initialNodes);
  }, [initialNodes, setNodes]);

  useEffect(() => {
    // Style edges to look premium (subtle glowing arrows, dashed/solid lines)
    const styledEdges = initialEdges.map(edge => {
      const isAnimated = edge.animated;
      return {
        ...edge,
        type: 'smoothstep',
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 20,
          height: 20,
          color: isAnimated ? '#0075de' : '#d4d4d4'
        },
        style: {
          stroke: isAnimated ? '#0075de' : '#d4d4d4',
          strokeWidth: isAnimated ? 2 : 1.5,
          strokeDasharray: isAnimated ? '5,5' : 'none'
        }
      };
    });
    setEdges(styledEdges);
  }, [initialEdges, setEdges]);

  const onNodeClick = (event, node) => {
    if (onSelectNode) {
      onSelectNode(node.data);
    }
  };

  const minimapStyle = {
    backgroundColor: '#0f172a',
    borderRadius: '12px',
    border: '1px solid #1e293b'
  };

  return (
    <div className="w-full h-full relative bg-[#090d16] rounded-2xl border border-slate-900 overflow-hidden shadow-2xl">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={onNodeClick}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.1}
        maxZoom={1.5}
        attributionPosition="bottom-left"
      >
        <Background color="#334155" gap={24} size={1} />
        
        {/* Customized Zoom/Pan controls */}
        <Controls 
          className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden [&_button]:bg-slate-950 [&_button]:border-slate-800 [&_button]:text-slate-400 [&_button:hover]:text-indigo-400 [&_button:hover]:bg-slate-900 transition-all shadow-lg" 
          showInteractive={false}
        />
        
        <MiniMap 
          style={minimapStyle}
          nodeColor={(node) => {
            switch (node.data?.simState) {
              case 'creating': return '#f59e0b';
              case 'created': return '#10b981';
              case 'destroying': return '#f43f5e';
              case 'destroyed': return '#64748b';
              case 'failed': return '#ef4444';
              default: return '#1e293b';
            }
          }}
          maskColor="rgba(15, 23, 42, 0.6)"
          nodeBorderRadius={6}
        />
      </ReactFlow>
    </div>
  );
}
