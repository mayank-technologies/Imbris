/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Diamond,
  Download,
  Loader2,
  MousePointer2,
  PenLine,
  Send,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import type { WhiteboardData, WhiteboardNode } from "../../types";
import {
  exportWhiteboardToJson,
  exportWhiteboardToPng,
  exportWhiteboardToSvg,
} from "../../utils/officeExporters";
import { safeFetchJson } from "../../utils/safeFetch";

interface WhiteboardCanvasProps {
  title: string;
  rawJson: string;
  theme: "light" | "dark";
  onChangeJson: (nextJson: string) => void;
  onNotice?: (msg: string) => void;
}

type ToolMode = "select" | "sticky" | "rect" | "diamond" | "text" | "pen" | "connect";

const SWATCHES = ["#F6E7B4", "#DCE8F7", "#E3F0DF", "#F5DDD4", "#ECEAE4"];

function parseBoard(raw: string, title: string): WhiteboardData {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.nodes)) {
      return {
        title: String(parsed.title || title || "Whiteboard"),
        nodes: parsed.nodes,
        edges: Array.isArray(parsed.edges) ? parsed.edges : [],
        paths: Array.isArray(parsed.paths) ? parsed.paths : [],
      };
    }
  } catch {
    // default board
  }
  return {
    title: title || "Idea Board",
    nodes: [
      { id: "n1", type: "sticky", x: 90, y: 120, w: 190, h: 96, text: "Core Problem", color: "#F6E7B4" },
      { id: "n2", type: "rect", x: 370, y: 120, w: 200, h: 96, text: "Proposed Solution", color: "#DCE8F7" },
      { id: "n3", type: "rect", x: 660, y: 120, w: 190, h: 96, text: "Expected Outcome", color: "#E3F0DF" },
    ],
    edges: [
      { id: "e1", from: "n1", to: "n2", label: "leads to" },
      { id: "e2", from: "n2", to: "n3", label: "delivers" },
    ],
    paths: [],
  };
}

export function WhiteboardCanvas({
  title,
  rawJson,
  theme,
  onChangeJson,
  onNotice,
}: WhiteboardCanvasProps) {
  const board = useMemo(() => parseBoard(rawJson, title), [rawJson, title]);
  const [tool, setTool] = useState<ToolMode>("select");
  const [activeColor, setActiveColor] = useState(SWATCHES[0]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [aiPrompt, setAiPrompt] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const drawingRef = useRef<string | null>(null);

  const commit = (next: WhiteboardData, saveUndo = true) => {
    if (saveUndo) setHistory((h) => [...h.slice(-19), rawJson]);
    onChangeJson(JSON.stringify(next, null, 2));
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    onChangeJson(prev);
  };

  const getSvgCoords = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * 1100,
      y: ((e.clientY - rect.top) / rect.height) * 680,
    };
  };

  const handleBoardPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.target !== svgRef.current) return;
    const { x, y } = getSvgCoords(e);

    if (tool === "pen") {
      const pid = `p_${Date.now().toString(36)}`;
      drawingRef.current = pid;
      commit({
        ...board,
        paths: [...board.paths, { id: pid, color: "#C96A3D", width: 2.5, points: [{ x, y }] }],
      });
      return;
    }

    if (tool === "sticky" || tool === "rect" || tool === "diamond" || tool === "text") {
      const id = `n_${Date.now().toString(36)}`;
      const w = tool === "text" ? 180 : 185;
      const h = tool === "text" ? 44 : 92;
      const node: WhiteboardNode = {
        id,
        type: tool,
        x: Math.max(10, Math.min(1080 - w, x - w / 2)),
        y: Math.max(10, Math.min(660 - h, y - h / 2)),
        w,
        h,
        text: tool === "text" ? "Section Title" : "New Idea",
        color: activeColor,
      };
      commit({ ...board, nodes: [...board.nodes, node] });
      setSelectedId(id);
      setTool("select");
      return;
    }

    setSelectedId(null);
    setConnectFromId(null);
  };

  const handleBoardPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const { x, y } = getSvgCoords(e);
    if (drawingRef.current) {
      const pid = drawingRef.current;
      onChangeJson(
        JSON.stringify(
          {
            ...board,
            paths: board.paths.map((p) =>
              p.id === pid ? { ...p, points: [...p.points, { x, y }] } : p
            ),
          },
          null,
          2
        )
      );
      return;
    }
    if (dragRef.current) {
      const { id, offsetX, offsetY } = dragRef.current;
      onChangeJson(
        JSON.stringify(
          {
            ...board,
            nodes: board.nodes.map((n) =>
              n.id === id
                ? {
                    ...n,
                    x: Math.max(0, Math.min(1100 - n.w, x - offsetX)),
                    y: Math.max(0, Math.min(680 - n.h, y - offsetY)),
                  }
                : n
            ),
          },
          null,
          2
        )
      );
    }
  };

  const handleBoardPointerUp = () => {
    dragRef.current = null;
    drawingRef.current = null;
  };

  const handleNodePointerDown = (e: React.PointerEvent, node: WhiteboardNode) => {
    e.stopPropagation();
    if (tool === "connect") {
      if (!connectFromId) {
        setConnectFromId(node.id);
        setSelectedId(node.id);
      } else if (connectFromId !== node.id) {
        commit({
          ...board,
          edges: [
            ...board.edges,
            { id: `e_${Date.now().toString(36)}`, from: connectFromId, to: node.id },
          ],
        });
        setConnectFromId(null);
      }
      return;
    }
    setSelectedId(node.id);
    if (svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * 1100;
      const py = ((e.clientY - rect.top) / rect.height) * 680;
      dragRef.current = { id: node.id, offsetX: px - node.x, offsetY: py - node.y };
    }
  };

  const selectedNode = board.nodes.find((n) => n.id === selectedId) || null;

  const deleteSelected = () => {
    if (!selectedId) return;
    commit({
      ...board,
      nodes: board.nodes.filter((n) => n.id !== selectedId),
      edges: board.edges.filter((e) => e.from !== selectedId && e.to !== selectedId),
    });
    setSelectedId(null);
  };

  const handleAiDiagram = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = aiPrompt.trim();
    if (!q || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const res = await safeFetchJson<any>("/api/workspaces/ai-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "whiteboard", instruction: q, currentPayload: board }),
      });
      if (!res.ok || !res.data?.ok || !Array.isArray(res.data?.payload?.nodes)) {
        throw new Error(res.data?.error || res.error || "AI could not generate board.");
      }
      commit(res.data.payload);
      setAiPrompt("");
      onNotice?.("Whiteboard diagram generated.");
    } catch (err: any) {
      setErrorMsg(err?.message || "AI draft failed.");
    } finally {
      setIsBusy(false);
    }
  };

  const nodeMap = new Map(board.nodes.map((n) => [n.id, n]));
  const isDark = theme === "dark";
  const edgeColor = isDark ? "#A8A49B" : "#57534E";

  const tools: Array<{ id: ToolMode; icon: React.ReactNode; label: string }> = [
    { id: "select", icon: <MousePointer2 className="w-3.5 h-3.5" />, label: "Select" },
    { id: "sticky", icon: <StickyNote className="w-3.5 h-3.5" />, label: "Sticky" },
    { id: "rect", icon: <Square className="w-3.5 h-3.5" />, label: "Box" },
    { id: "diamond", icon: <Diamond className="w-3.5 h-3.5" />, label: "Decision" },
    { id: "text", icon: <Type className="w-3.5 h-3.5" />, label: "Text" },
    { id: "connect", icon: <ArrowRight className="w-3.5 h-3.5" />, label: "Link" },
    { id: "pen", icon: <PenLine className="w-3.5 h-3.5" />, label: "Draw" },
  ];

  return (
    <div className="flex flex-col h-full bg-[#FAF9F5] dark:bg-[#1A1918] text-slate-900 dark:text-slate-100">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]">
        <div className="flex items-center gap-1 flex-wrap">
          {tools.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTool(t.id);
                setConnectFromId(null);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md border cursor-pointer whitespace-nowrap shrink-0 ${
                tool === t.id
                  ? "bg-[#C96A3D] text-white border-[#C96A3D]"
                  : "bg-white dark:bg-[#1A1918] border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D]"
              }`}
              title={t.label}
            >
              {t.icon}
              <span className="hidden xl:inline">{t.label}</span>
            </button>
          ))}
          <div className="flex items-center gap-1 ml-1">
            {SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => {
                  setActiveColor(hex);
                  if (selectedNode) {
                    commit({
                      ...board,
                      nodes: board.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, color: hex } : n
                      ),
                    });
                  }
                }}
                aria-label={`Color ${hex}`}
                className={`w-4 h-4 rounded-full border cursor-pointer ${
                  activeColor === hex ? "ring-2 ring-[#C96A3D] border-white" : "border-slate-400/50"
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={handleUndo}
            disabled={history.length === 0}
            className="p-1.5 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] disabled:opacity-35 cursor-pointer"
            title="Undo"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          {selectedNode && (
            <button
              type="button"
              onClick={deleteSelected}
              className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
              title="Delete selected item"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => exportWhiteboardToJson(board, title)}
            className="px-2 py-1.5 text-xs rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] cursor-pointer"
          >
            JSON
          </button>
          <button
            type="button"
            onClick={() => exportWhiteboardToSvg(board, title, isDark)}
            className="px-2 py-1.5 text-xs rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] cursor-pointer"
          >
            SVG
          </button>
          <button
            type="button"
            onClick={() => exportWhiteboardToPng(board, title, isDark)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#C96A3D] hover:bg-[#b55c31] text-white cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> PNG
          </button>
        </div>
      </div>

      {/* Selected Node Inline Text Editor */}
      {selectedNode && (
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918]">
          <span className="text-[11px] text-slate-400">Label</span>
          <input
            type="text"
            value={selectedNode.text}
            onChange={(e) =>
              commit(
                {
                  ...board,
                  nodes: board.nodes.map((n) =>
                    n.id === selectedNode.id ? { ...n, text: e.target.value } : n
                  ),
                },
                false
              )
            }
            className="flex-1 min-w-0 text-xs bg-transparent focus:outline-none"
          />
          {tool === "connect" && connectFromId && (
            <span className="text-[11px] text-[#C96A3D]">Click a second node to connect</span>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900/50">
          {errorMsg}
        </div>
      )}

      {/* Interactive Vector Board */}
      <div className="flex-1 overflow-auto p-3">
        <svg
          ref={svgRef}
          viewBox="0 0 1100 680"
          onPointerDown={handleBoardPointerDown}
          onPointerMove={handleBoardPointerMove}
          onPointerUp={handleBoardPointerUp}
          onPointerLeave={handleBoardPointerUp}
          className={`w-full h-full min-h-[380px] rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] select-none touch-none ${
            tool === "pen" ? "cursor-crosshair" : "cursor-default"
          }`}
          style={{
            backgroundColor: isDark ? "#1A1918" : "#FAF9F5",
            backgroundImage: isDark
              ? "radial-gradient(#3A3835 1px, transparent 1px)"
              : "radial-gradient(#D8D4C9 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        >
          <defs>
            <marker
              id="imbris-wb-arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill={edgeColor} />
            </marker>
          </defs>

          {board.edges.map((edge) => {
            const a = nodeMap.get(edge.from);
            const b = nodeMap.get(edge.to);
            if (!a || !b) return null;
            const x1 = a.x + a.w / 2;
            const y1 = a.y + a.h / 2;
            const x2 = b.x + b.w / 2;
            const y2 = b.y + b.h / 2;
            return (
              <g key={edge.id}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={edgeColor}
                  strokeWidth={1.8}
                  markerEnd="url(#imbris-wb-arrow)"
                />
                {edge.label && (
                  <text
                    x={(x1 + x2) / 2}
                    y={(y1 + y2) / 2 - 6}
                    textAnchor="middle"
                    fontSize={11}
                    fill={edgeColor}
                  >
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}

          {board.paths.map((p) => {
            if (p.points.length < 2) return null;
            const d = p.points.map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x} ${pt.y}`).join(" ");
            return (
              <path
                key={p.id}
                d={d}
                fill="none"
                stroke={p.color}
                strokeWidth={p.width}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}

          {board.nodes.map((node) => {
            const isSel = selectedId === node.id || connectFromId === node.id;
            const cx = node.x + node.w / 2;
            const cy = node.y + node.h / 2;
            return (
              <g
                key={node.id}
                onPointerDown={(e) => handleNodePointerDown(e, node)}
                className="cursor-grab active:cursor-grabbing"
              >
                {node.type === "diamond" ? (
                  <polygon
                    points={`${cx},${node.y} ${node.x + node.w},${cy} ${cx},${node.y + node.h} ${node.x},${cy}`}
                    fill={node.color}
                    stroke={isSel ? "#C96A3D" : "#57534E"}
                    strokeWidth={isSel ? 2.4 : 1.1}
                  />
                ) : node.type === "text" ? (
                  <rect
                    x={node.x}
                    y={node.y}
                    width={node.w}
                    height={node.h}
                    rx={6}
                    fill="transparent"
                    stroke={isSel ? "#C96A3D" : "transparent"}
                    strokeDasharray="4 3"
                  />
                ) : (
                  <rect
                    x={node.x}
                    y={node.y}
                    width={node.w}
                    height={node.h}
                    rx={node.type === "sticky" ? 4 : 10}
                    fill={node.color}
                    stroke={isSel ? "#C96A3D" : "#57534E"}
                    strokeOpacity={isSel ? 1 : 0.35}
                    strokeWidth={isSel ? 2.4 : 1.1}
                  />
                )}
                <text
                  x={cx}
                  y={cy + 4}
                  textAnchor="middle"
                  fontSize={node.type === "text" ? 15 : 13}
                  fontWeight={node.type === "text" ? 600 : 500}
                  fill={node.type === "text" ? (isDark ? "#ECEAE4" : "#1C1B18") : "#1C1B18"}
                  style={{ pointerEvents: "none" }}
                >
                  {node.text.slice(0, 32)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* AI Diagram Prompt */}
      <form
        onSubmit={handleAiDiagram}
        className="flex items-center gap-2 px-3 py-2 border-t border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]"
      >
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder="Ask AI to map a system architecture, user flow, or mind map…"
          className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-xs focus:outline-none focus:border-[#C96A3D]"
        />
        <button
          type="submit"
          disabled={!aiPrompt.trim() || isBusy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c31] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
        >
          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          Map
        </button>
      </form>
    </div>
  );
}
