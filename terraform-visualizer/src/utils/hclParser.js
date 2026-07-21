/**
 * Parses HCL, DOT, or JSON input and returns nodes and edges for visualization.
 */
export function parseTerraformInput(input) {
  if (!input || typeof input !== 'string') {
    return { nodes: [], edges: [] };
  }

  const trimmed = input.trim();

  // 1. Detect JSON
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      return parseJSON(parsed);
    } catch (e) {
      console.warn("Attempted to parse JSON but failed. Falling back to text parser.", e);
    }
  }

  // 2. Detect DOT format (Graphviz)
  if (trimmed.toLowerCase().includes('digraph') || (trimmed.includes('->') && trimmed.includes('{'))) {
    return parseDOT(trimmed);
  }

  // 3. Fallback to HCL parser
  return parseHCL(trimmed);
}

/**
 * Parses Terraform Plan or State JSON
 */
function parseJSON(json) {
  const nodes = [];
  const edges = [];
  const nodeMap = new Map();

  // Helper to extract provider from type
  const getProvider = (type) => {
    if (!type) return 'custom';
    const firstUnderscore = type.indexOf('_');
    return firstUnderscore > -1 ? type.substring(0, firstUnderscore) : 'custom';
  };

  // Case A: Terraform Plan JSON (contains resource_changes)
  if (json.resource_changes && Array.isArray(json.resource_changes)) {
    json.resource_changes.forEach((change) => {
      const address = change.address;
      const type = change.type;
      const name = change.name;
      const actions = change.change ? change.change.actions : ['no-op'];
      
      let status = 'no-op';
      if (actions.includes('create')) status = 'create';
      else if (actions.includes('delete') && actions.includes('create')) status = 'replace';
      else if (actions.includes('delete')) status = 'delete';
      else if (actions.includes('update')) status = 'update';

      const provider = getProvider(type);

      const node = {
        id: address,
        label: name,
        type: 'resourceNode', // Custom node type for React Flow
        data: {
          address,
          type,
          name,
          provider,
          status, // 'create', 'update', 'delete', 'no-op', etc.
          raw: JSON.stringify(change, null, 2),
          dependencies: []
        }
      };

      nodes.push(node);
      nodeMap.set(address, node);
    });

    // Extract dependencies from configuration.root_module
    if (json.configuration && json.configuration.root_module && Array.isArray(json.configuration.root_module.resources)) {
      json.configuration.root_module.resources.forEach((res) => {
        const address = res.address;
        const deps = res.depends_on || [];
        
        deps.forEach((dep) => {
          // Add edge if both exist
          edges.push({
            id: `edge-${dep}-${address}`,
            source: dep,
            target: address,
            animated: true,
            style: { stroke: '#4f46e5' }
          });
          
          const node = nodeMap.get(address);
          if (node) {
            node.data.dependencies.push(dep);
          }
        });
      });
    }
    return { nodes, edges };
  }

  // Case B: Terraform State JSON (contains resources)
  if (json.resources && Array.isArray(json.resources)) {
    json.resources.forEach((res) => {
      const type = res.type;
      const name = res.name;
      const provider = getProvider(type);
      const address = `${type}.${name}`;
      
      // State means it is already created
      const node = {
        id: address,
        label: name,
        type: 'resourceNode',
        data: {
          address,
          type,
          name,
          provider,
          status: 'no-op', // already exists
          raw: JSON.stringify(res, null, 2),
          dependencies: res.depends_on || []
        }
      };

      nodes.push(node);
      nodeMap.set(address, node);

      if (Array.isArray(res.depends_on)) {
        res.depends_on.forEach((dep) => {
          edges.push({
            id: `edge-${dep}-${address}`,
            source: dep,
            target: address,
            animated: false
          });
        });
      }
    });
    return { nodes, edges };
  }

  // Case C: Generic simple JSON configuration list
  if (Array.isArray(json)) {
    json.forEach((item) => {
      if (item.address || (item.type && item.name)) {
        const address = item.address || `${item.type}.${item.name}`;
        const type = item.type || 'resource';
        const name = item.name || 'name';
        const provider = item.provider || getProvider(type);

        nodes.push({
          id: address,
          label: name,
          type: 'resourceNode',
          data: {
            address,
            type,
            name,
            provider,
            status: item.status || 'create',
            raw: JSON.stringify(item, null, 2),
            dependencies: item.dependencies || []
          }
        });

        if (Array.isArray(item.dependencies)) {
          item.dependencies.forEach((dep) => {
            edges.push({
              id: `edge-${dep}-${address}`,
              source: dep,
              target: address,
              animated: true
            });
          });
        }
      }
    });
    return { nodes, edges };
  }

  return { nodes: [], edges: [] };
}

/**
 * Parses Graphviz DOT file
 */
function parseDOT(dotString) {
  const nodes = [];
  const edges = [];
  const nodeSet = new Set();

  const lines = dotString.split('\n');
  const edgeRegex = /"([^"]+)"\s*->\s*"([^"]+)"/;
  const labelRegex = /"([^"]+)"\s*\[\s*label\s*=\s*"([^"]+)"/;

  // Helper to extract provider from type
  const getProvider = (type) => {
    if (!type) return 'custom';
    const firstUnderscore = type.indexOf('_');
    return firstUnderscore > -1 ? type.substring(0, firstUnderscore) : 'custom';
  };

  // Helper to create a node if not exists
  const ensureNode = (id) => {
    if (nodeSet.has(id)) return;
    
    // Ignore meta nodes like "[root] root" or providers
    if (id.includes('[root] root') || id.includes('provider[')) {
      return;
    }

    nodeSet.add(id);

    // Clean up node address. Standard format: "aws_instance.web" or "[root] aws_instance.web (expand)"
    let address = id;
    if (id.startsWith('[root] ')) {
      address = id.substring(7);
    }
    if (address.endsWith(' (expand)')) {
      address = address.substring(0, address.length - 9);
    }

    // Split into type and name
    const parts = address.split('.');
    const type = parts[0] || 'resource';
    const name = parts.slice(1).join('.') || 'resource';
    const provider = getProvider(type);

    nodes.push({
      id: address,
      label: name,
      type: 'resourceNode',
      data: {
        address,
        type,
        name,
        provider,
        status: 'create', // default
        raw: `Source address: ${id}`,
        dependencies: []
      }
    });
  };

  // First pass: extract edges and find nodes
  lines.forEach((line) => {
    const match = edgeRegex.exec(line);
    if (match) {
      const source = match[1];
      const target = match[2];

      // Ignore meta root node or meta providers in visualization
      if (source.includes('[root] root') || target.includes('[root] root') ||
          source.includes('provider[') || target.includes('provider[')) {
        return;
      }

      // Clean up addresses
      let cleanSource = source.startsWith('[root] ') ? source.substring(7) : source;
      if (cleanSource.endsWith(' (expand)')) cleanSource = cleanSource.substring(0, cleanSource.length - 9);

      let cleanTarget = target.startsWith('[root] ') ? target.substring(7) : target;
      if (cleanTarget.endsWith(' (expand)')) cleanTarget = cleanTarget.substring(0, cleanTarget.length - 9);

      ensureNode(cleanSource);
      ensureNode(cleanTarget);

      edges.push({
        id: `edge-${cleanSource}-${cleanTarget}`,
        source: cleanSource,
        target: cleanTarget,
        animated: true
      });
    }
  });

  // Second pass: fill dependencies list on nodes
  edges.forEach((edge) => {
    const targetNode = nodes.find(n => n.id === edge.target);
    if (targetNode) {
      targetNode.data.dependencies.push(edge.source);
    }
  });

  return { nodes, edges };
}

/**
 * A custom lightweight parser for HCL code
 */
function parseHCL(hclString) {
  const nodes = [];
  const edges = [];
  const nodeMap = new Map();

  // Remove single line and multi-line comments
  let cleanHcl = hclString
    .replace(/\/\*[\s\S]*?\*\//g, '') // remove /* ... */
    .replace(/#.*$/gm, '')           // remove # ...
    .replace(/\/\/.*$/gm, '');       // remove // ...

  // Regex to match block declarations: resource, variable, output, module, provider, data
  // Capture: Type (resource/variable/etc), TypeArg (e.g. "aws_instance"), NameArg (e.g. "web")
  // We match outer block braces correctly. Since JS regex doesn't support nested braces easily,
  // we find all declarations and then parse their inner content.
  
  const blockRegex = /(resource|data|variable|output|module|provider)\s+"?([a-zA-Z0-9_-]+)"?(?:\s+"?([a-zA-Z0-9_-]+)"?)?\s*\{/g;
  
  let match;
  const blocks = [];

  // Find all blocks and their starting position
  while ((match = blockRegex.exec(cleanHcl)) !== null) {
    blocks.push({
      blockType: match[1],
      typeArg: match[2],
      nameArg: match[3],
      startIndex: match.index,
      contentStart: match.index + match[0].length
    });
  }

  // For each block, extract its content by finding the matching closing brace
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const nextBlockStart = i + 1 < blocks.length ? blocks[i + 1].startIndex : cleanHcl.length;
    
    // Find matching brace
    let braceCount = 1;
    let index = block.contentStart;
    let content = "";
    
    while (index < nextBlockStart && braceCount > 0) {
      const char = cleanHcl[index];
      if (char === '{') braceCount++;
      else if (char === '}') braceCount--;
      
      if (braceCount > 0) {
        content += char;
      }
      index++;
    }
    
    block.content = content;
    block.endIndex = index;
  }

  // Parse resources, variables, data, etc.
  blocks.forEach((block) => {
    if (block.blockType === 'resource' || block.blockType === 'data') {
      const type = block.typeArg;
      const name = block.nameArg;
      const isData = block.blockType === 'data';
      
      const address = isData ? `data.${type}.${name}` : `${type}.${name}`;
      const firstUnderscore = type.indexOf('_');
      const provider = firstUnderscore > -1 ? type.substring(0, firstUnderscore) : 'custom';

      // Parse status (can look inside block for mocks, e.g. status = "update")
      let status = 'create';
      const statusMatch = /status\s*=\s*"([^"]+)"/.exec(block.content);
      if (statusMatch) {
        status = statusMatch[1];
      }

      const node = {
        id: address,
        label: name,
        type: 'resourceNode',
        data: {
          address,
          type: isData ? `data.${type}` : type,
          name,
          provider,
          status,
          raw: `${block.blockType} "${type}" "${name}" {\n${block.content.trim().split('\n').map(l => '  ' + l.trim()).join('\n')}\n}`,
          dependencies: [],
          isData
        }
      };

      nodes.push(node);
      nodeMap.set(address, node);
    }
  });

  // Second pass: Find dependencies for each resource
  nodes.forEach((node) => {
    const targetBlock = blocks.find(b => {
      const isData = node.data.isData;
      const prefix = isData ? 'data.' : '';
      const bAddress = isData ? `data.${b.typeArg}.${b.nameArg}` : `${b.typeArg}.${b.nameArg}`;
      return (b.blockType === 'resource' || b.blockType === 'data') && bAddress === node.id;
    });

    if (!targetBlock) return;

    const content = targetBlock.content;
    const dependencies = new Set();

    // 1. Parse explicit: depends_on = [ ... ]
    const dependsOnRegex = /depends_on\s*=\s*\[([\s\S]*?)\]/;
    const dependsOnMatch = dependsOnRegex.exec(content);
    if (dependsOnMatch) {
      const items = dependsOnMatch[1].split(',');
      items.forEach((item) => {
        const cleanItem = item.replace(/["'\[\]\s]/g, '');
        if (cleanItem) {
          dependencies.add(cleanItem);
        }
      });
    }

    // 2. Parse implicit references (e.g. aws_vpc.main.id or data.aws_ami.ubuntu.id)
    // We scan for references to other nodes in the workspace
    nodes.forEach((otherNode) => {
      if (otherNode.id === node.id) return; // ignore self
      
      // Match otherNode.id followed by a dot, bracket, quote, space, or end of line
      // E.g. "aws_vpc.main.id", "aws_vpc.main", "aws_vpc.main,"
      const escapedId = otherNode.id.replace(/\./g, '\\.');
      const refRegex = new RegExp(`\\b${escapedId}\\b`, 'g');
      
      // Exclude depends_on match area to avoid duplication
      const contentWithoutDependsOn = content.replace(dependsOnRegex, '');
      
      if (refRegex.test(contentWithoutDependsOn)) {
        dependencies.add(otherNode.id);
      }
    });

    node.data.dependencies = Array.from(dependencies);

    // Create edges
    node.data.dependencies.forEach((dep) => {
      edges.push({
        id: `edge-${dep}-${node.id}`,
        source: dep,
        target: node.id,
        animated: true,
        style: { stroke: 'rgba(255, 255, 255, 0.15)' }
      });
    });
  });

  return { nodes, edges };
}
