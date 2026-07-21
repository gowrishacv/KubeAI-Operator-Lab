/**
 * Computes topological layers ( Kahn's algorithm ) for resources
 * Returns an array of layers, where each layer contains node IDs that can execute in parallel.
 * If a cycle is detected, returns the cycle details or throws.
 */
export function computeTopologicalLayers(nodes, edges) {
  const nodeIds = nodes.map(n => n.id);
  const adj = new Map(nodeIds.map(id => [id, []]));
  const inDegree = new Map(nodeIds.map(id => [id, 0]));

  // Build adjacency list and in-degrees
  // Edges are defined as source -> target, meaning target depends on source.
  // In Kahn's: dependencies (sources) must execute first.
  edges.forEach(edge => {
    const u = edge.source;
    const v = edge.target;
    if (adj.has(u) && adj.has(v)) {
      adj.get(u).push(v);
      inDegree.set(v, inDegree.get(v) + 1);
    }
  });

  // Find initial nodes with 0 in-degree
  let queue = nodeIds.filter(id => inDegree.get(id) === 0);
  const layers = [];
  let processedCount = 0;

  while (queue.length > 0) {
    // Current layer contains all nodes in the queue
    layers.push([...queue]);
    processedCount += queue.length;

    const nextQueue = [];
    for (const u of queue) {
      const neighbors = adj.get(u) || [];
      for (const v of neighbors) {
        inDegree.set(v, inDegree.get(v) - 1);
        if (inDegree.get(v) === 0) {
          nextQueue.push(v);
        }
      }
    }
    queue = nextQueue;
  }

  if (processedCount < nodes.length) {
    // Cycle detected
    // Find nodes remaining with inDegree > 0 to diagnose
    const cycleNodes = nodeIds.filter(id => inDegree.get(id) > 0);
    return {
      hasCycle: true,
      cycleNodes,
      layers: []
    };
  }

  return {
    hasCycle: false,
    layers
  };
}

/**
 * Computes node coordinates using a rank-based layout.
 * We layout the graph from left to right (horizontal hierarchy).
 */
export function layoutNodes(nodes, edges, direction = 'LR') {
  const { hasCycle, layers } = computeTopologicalLayers(nodes, edges);
  
  if (hasCycle || layers.length === 0) {
    // Fallback simple layout: circle or grid
    return nodes.map((node, idx) => ({
      ...node,
      position: {
        x: (idx % 4) * 220,
        y: Math.floor(idx / 4) * 120
      }
    }));
  }

  const gapX = 300;
  const gapY = 130;

  // Map from node ID to its layer and vertical index
  const nodePositions = new Map();
  
  layers.forEach((layer, layerIdx) => {
    const layerHeight = (layer.length - 1) * gapY;
    const startY = -layerHeight / 2; // Center nodes vertically around 0
    
    layer.forEach((nodeId, nodeIdx) => {
      nodePositions.set(nodeId, {
        x: layerIdx * gapX,
        y: startY + nodeIdx * gapY
      });
    });
  });

  return nodes.map(node => {
    const pos = nodePositions.get(node.id) || { x: 0, y: 0 };
    return {
      ...node,
      position: pos
    };
  });
}

/**
 * Helper to generate mock Terraform CLI logs based on node state and operation type.
 */
export function generateMockLog(nodeId, type, state, mode = 'apply') {
  const timestamp = new Date().toLocaleTimeString();
  const cleanId = nodeId;

  if (mode === 'apply') {
    switch (state) {
      case 'Creating':
        return `[${timestamp}] ${cleanId}: Creating...`;
      case 'Created':
        return `[${timestamp}] ${cleanId}: Creation complete after ${Math.floor(Math.random() * 3) + 2}s`;
      case 'Failed':
        return `[${timestamp}] 🛑 Error: ${cleanId}: Failed to create resource!`;
      default:
        return null;
    }
  } else {
    // Destroy mode
    switch (state) {
      case 'Destroying':
        return `[${timestamp}] ${cleanId}: Destroying...`;
      case 'Destroyed':
        return `[${timestamp}] ${cleanId}: Destruction complete after ${Math.floor(Math.random() * 2) + 1}s`;
      case 'Failed':
        return `[${timestamp}] 🛑 Error: ${cleanId}: Failed to destroy resource!`;
      default:
        return null;
    }
  }
}
