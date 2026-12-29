/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Code2, FileText, GitCompare, Cpu } from "lucide-react";
import { ChatSession } from "../types";

interface SuggestedPromptsProps {
  onSelectPrompt: (prompt: string, mode: ChatSession["mode"]) => void;
}

export function SuggestedPrompts({ onSelectPrompt }: SuggestedPromptsProps) {
  const starters = [
    {
      icon: <GitCompare className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />,
      label: "Analyze & Compare",
      prompt:
        "Compare Next.js vs Vite + React for a fast SaaS product. Give real trade-offs, blind spots, and a clear final recommendation.",
      mode: "general" as const,
    },
    {
      icon: <FileText className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />,
      label: "Draft a Memo / PDF",
      prompt:
        "Create a sharp executive strategy brief covering key KPIs, risks, 90-day roadmap table, and recommendations.",
      mode: "pdf" as const,
    },
    {
      icon: <Code2 className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />,
      label: "Build an App",
      prompt:
        "Build a clean interactive GST & profit margin calculator web app in INR with dark/light mode and copyable results.",
      mode: "builder" as const,
    },
    {
      icon: <Cpu className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />,
      label: "Deep Agent Task",
      prompt:
        "Research the Indian EV two-wheeler market in 2026: top brands, range, pricing, key risks, and give a crisp comparison table.",
      mode: "agent" as const,
    },
  ];

  return (
    <div
      className="flex flex-wrap items-center justify-center gap-2 w-full max-w-2xl mx-auto"
      id="nexa-suggested-prompts"
    >
      {starters.map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={() => onSelectPrompt(item.prompt, item.mode)}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-stone-200 dark:border-[#3A3835] bg-white/80 dark:bg-[#262624] hover:border-[#C96A3D]/60 hover:bg-stone-50 dark:hover:bg-[#302F2C] text-[12.5px] font-medium text-stone-700 dark:text-[#ECEAE4] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
