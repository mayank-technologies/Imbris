/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { Brain, ListCollapse, PanelRightOpen, Shapes, Table2 } from "lucide-react";
import { SmartToolbarPrefs } from "../types";

interface SmartChatToolbarProps {
  prefs: SmartToolbarPrefs;
  onTogglePref: (key: keyof SmartToolbarPrefs) => void;
  activeMemoryCount: number;
  totalMemoryCount: number;
  onOpenMemoryModal: () => void;
  canvasArtifactCount: number;
  isCanvasOpen: boolean;
  onQuickCanvas: () => void;
  disabled?: boolean;
}

export function SmartChatToolbar({
  prefs,
  onTogglePref,
  activeMemoryCount,
  totalMemoryCount,
  onOpenMemoryModal,
  canvasArtifactCount,
  isCanvasOpen,
  onQuickCanvas,
  disabled = false,
}: SmartChatToolbarProps) {
  const baseBtnClass =
    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#C96A3D]";

  const getToggleClass = (active: boolean) =>
    active
      ? `${baseBtnClass} border-[#C96A3D]/60 bg-[#C96A3D]/10 text-[#C96A3D] dark:text-[#e38659] font-semibold`
      : `${baseBtnClass} border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-white`;

  return (
    <div
      id="imbris-smart-toolbar"
      className="mb-2 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar py-0.5 select-none"
      role="toolbar"
      aria-label="Imbris smart chat controls"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          id="smart-toolbar-memory-btn"
          disabled={disabled}
          onClick={onOpenMemoryModal}
          className={getToggleClass(activeMemoryCount > 0)}
          title="Manage persistent cross-chat Memory"
        >
          <Brain className="w-3.5 h-3.5 shrink-0" />
          <span>Memory</span>
          {totalMemoryCount > 0 && (
            <>
              <span aria-hidden="true" className="opacity-50">
                ·
              </span>
              <span className="tabular-nums font-mono text-[10.5px]">
                {activeMemoryCount}
              </span>
            </>
          )}
        </button>

        <button
          type="button"
          id="smart-toolbar-tldr-btn"
          disabled={disabled}
          aria-pressed={prefs.autoTldr}
          onClick={() => onTogglePref("autoTldr")}
          className={getToggleClass(prefs.autoTldr)}
          title="Start answers with a 3-bullet TL;DR summary"
        >
          <ListCollapse className="w-3.5 h-3.5 shrink-0" />
          <span>Auto TL;DR</span>
        </button>

        <button
          type="button"
          id="smart-toolbar-compare-btn"
          disabled={disabled}
          aria-pressed={prefs.compareTable}
          onClick={() => onTogglePref("compareTable")}
          className={getToggleClass(prefs.compareTable)}
          title="Structure trade-offs and choices into sortable comparison tables"
        >
          <Table2 className="w-3.5 h-3.5 shrink-0" />
          <span>Compare</span>
        </button>

        <button
          type="button"
          id="smart-toolbar-visual-btn"
          disabled={disabled}
          aria-pressed={prefs.visualAnswer}
          onClick={() => onTogglePref("visualAnswer")}
          className={getToggleClass(prefs.visualAnswer)}
          title="Include diagrams, flowcharts, or visual Canvas cards in replies"
        >
          <Shapes className="w-3.5 h-3.5 shrink-0" />
          <span>Visual</span>
        </button>
      </div>

      <button
        type="button"
        id="smart-toolbar-canvas-btn"
        disabled={disabled}
        aria-pressed={isCanvasOpen}
        onClick={onQuickCanvas}
        className={getToggleClass(isCanvasOpen)}
        title={
          canvasArtifactCount > 0
            ? "Toggle split-pane Canvas workspace"
            : "Open latest answer or starter workspace in Canvas"
        }
      >
        <PanelRightOpen className="w-3.5 h-3.5 shrink-0" />
        <span>Canvas</span>
        {canvasArtifactCount > 0 && (
          <>
            <span aria-hidden="true" className="opacity-50">
              ·
            </span>
            <span className="tabular-nums font-mono text-[10.5px]">
              {canvasArtifactCount}
            </span>
          </>
        )}
      </button>
    </div>
  );
}
