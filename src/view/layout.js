import dagre from '@dagrejs/dagre';

/** Layout constants (see 架构设计.md §6.3). */
export const NODE_HEIGHT = 52;
export const NODE_MIN_WIDTH = 160;
export const NODESEP = 32;
export const RANKSEP = 56;

/** Node width estimated from title length: max(160, 12px * chars + 40). */
export function nodeWidth(title) {
  const chars = [...String(title ?? '')].length;
  return Math.max(NODE_MIN_WIDTH, 12 * chars + 40);
}

/**
 * Compute node positions and edge paths with dagre.
 * rankdir 'BT' puts the start node at the bottom and the goal at the top.
 *
 * @param {{nodes: {id: string, title: string}[], edges: {from: string, to: string}[]}} graph
 * @returns {{
 *   nodes: {id: string, x: number, y: number, width: number, height: number}[],
 *   edges: {from: string, to: string, points: {x: number, y: number}[]}[],
 *   width: number, height: number
 * }} node x/y are the CENTER of each node; edge points are a polyline in the
 *   same coordinate space (first point at `from`, last point at `to`).
 */
export function layoutGraph({ nodes, edges }) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'BT', nodesep: NODESEP, ranksep: RANKSEP, marginx: 24, marginy: 24 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const node of nodes) {
    g.setNode(node.id, { width: nodeWidth(node.title), height: NODE_HEIGHT });
  }
  for (const edge of edges) {
    g.setEdge(edge.from, edge.to);
  }
  dagre.layout(g);

  const placedNodes = nodes.map((node) => {
    const pos = g.node(node.id);
    return { id: node.id, x: pos.x, y: pos.y, width: pos.width, height: pos.height };
  });
  const placedEdges = edges.map((edge) => {
    const label = g.edge(edge.from, edge.to);
    const points = (label?.points ?? []).map((pt) => ({ x: pt.x, y: pt.y }));
    return { from: edge.from, to: edge.to, points };
  });
  const graph = g.graph();
  return {
    nodes: placedNodes,
    edges: placedEdges,
    width: graph.width ?? 0,
    height: graph.height ?? 0,
  };
}
