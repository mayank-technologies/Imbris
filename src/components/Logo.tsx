/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { motion } from "motion/react";

interface LogoProps {
  size?: number;
  showText?: boolean;
  textClass?: string;
  animate?: boolean;
}

export function Logo({
  size = 36,
  showText = true,
  textClass = "text-xl font-bold tracking-tight",
  animate = true,
}: LogoProps) {
  const strokeColor = "currentColor";

  // Smooth stroke-draw animation variants for the Imbris Aperture Prism
  const drawVariants = {
    initial: { pathLength: 0, opacity: 0 },
    enter: (custom: number) => ({
      pathLength: 1,
      opacity: 1,
      transition: { duration: 0.8, delay: custom * 0.14, ease: "easeInOut" },
    }),
  };

  const coreVariants = {
    initial: { scale: 0.2, opacity: 0 },
    enter: {
      scale: 1,
      opacity: 1,
      transition: { duration: 0.5, delay: 0.45, ease: "easeOut" },
    },
  };

  const textVariants = {
    initial: { opacity: 0, x: -8 },
    enter: {
      opacity: 1,
      x: 0,
      transition: { duration: 0.55, delay: 0.2, ease: "easeOut" },
    },
  };

  const svgLogo = (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Imbris Intelligence emblem"
      className="w-full h-full select-none"
      preserveAspectRatio="xMidYMid meet"
    >
      {/* Left Orbital Aperture Arc */}
      <motion.path
        d="M 35 21 C 16 34, 16 66, 35 79"
        stroke={strokeColor}
        strokeWidth={7}
        strokeLinecap="round"
        strokeLinejoin="round"
        variants={animate ? (drawVariants as any) : undefined}
        custom={0}
        initial={animate ? "initial" : undefined}
        animate={animate ? "enter" : undefined}
      />

      {/* Right Orbital Aperture Arc */}
      <motion.path
        d="M 65 21 C 84 34, 84 66, 65 79"
        stroke={strokeColor}
        strokeWidth={7}
        strokeLinecap="round"
        strokeLinejoin="round"
        variants={animate ? (drawVariants as any) : undefined}
        custom={0.5}
        initial={animate ? "initial" : undefined}
        animate={animate ? "enter" : undefined}
      />

      {/* Upper Intelligence Axis */}
      <motion.path
        d="M 50 15 L 50 33"
        stroke={strokeColor}
        strokeWidth={7}
        strokeLinecap="round"
        variants={animate ? (drawVariants as any) : undefined}
        custom={1.2}
        initial={animate ? "initial" : undefined}
        animate={animate ? "enter" : undefined}
      />

      {/* Lower Intelligence Axis */}
      <motion.path
        d="M 50 67 L 50 85"
        stroke={strokeColor}
        strokeWidth={7}
        strokeLinecap="round"
        variants={animate ? (drawVariants as any) : undefined}
        custom={1.2}
        initial={animate ? "initial" : undefined}
        animate={animate ? "enter" : undefined}
      />

      {/* Central Copper-Terracotta Focal Prism Core */}
      <motion.polygon
        points="50,38 62,50 50,62 38,50"
        fill="#C96A3D"
        style={{ transformOrigin: "50px 50px" }}
        variants={animate ? (coreVariants as any) : undefined}
        initial={animate ? "initial" : undefined}
        animate={animate ? "enter" : undefined}
      />
    </svg>
  );

  const logoNode = (
    <div
      className="relative flex items-center justify-center shrink-0 bg-transparent text-[#14213D] dark:text-white"
      style={{ width: size, height: size, aspectRatio: "1/1" }}
      id="nexa-logo-container"
    >
      <div className="w-full h-full">{svgLogo}</div>
    </div>
  );

  if (!showText) {
    return logoNode;
  }

  return (
    <div className="flex items-center gap-2.5 select-none" id="nexa-logo-and-brand">
      {logoNode}
      <motion.div
        className="flex flex-col leading-none font-sans"
        variants={animate ? (textVariants as any) : undefined}
        initial={animate ? "initial" : undefined}
        animate={animate ? "enter" : undefined}
      >
        <div className={`${textClass} flex items-baseline tracking-tight leading-none`}>
          <span className="text-[#14213D] dark:text-white font-extrabold">Imbris</span>
          <span className="text-[#C96A3D] font-black ml-[1px]">.</span>
        </div>
        <span className="text-[8px] font-bold uppercase tracking-[0.22em] text-slate-400 dark:text-slate-400 mt-0.5 leading-none">
          Intelligence
        </span>
      </motion.div>
    </div>
  );
}
