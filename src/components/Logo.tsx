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
  onDark?: boolean;
}

export function Logo({
  size = 36,
  showText = true,
  textClass = "text-xl font-bold tracking-tight",
  animate = true,
  onDark = false,
}: LogoProps) {
  const imageFilterClass = onDark
    ? "brightness-0 invert"
    : "dark:brightness-0 dark:invert";

  const brandTextClass = onDark
    ? "text-white font-extrabold"
    : "text-[#14213D] dark:text-white font-extrabold";

  const textVariants = {
    initial: { opacity: 0, x: -8 },
    enter: {
      opacity: 1,
      x: 0,
      transition: { duration: 0.55, delay: 0.15, ease: "easeOut" },
    },
  };

  const logoImg = animate ? (
    <motion.img
      src="/assets/aistudio/image_64354eec.png"
      alt="Imbris Intelligence emblem"
      draggable={false}
      initial={{ scale: 0.78, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.65, ease: "easeOut" }}
      className={`w-full h-full object-contain select-none transition-[filter] duration-200 ${imageFilterClass}`}
    />
  ) : (
    <img
      src="/assets/aistudio/image_64354eec.png"
      alt="Imbris Intelligence emblem"
      draggable={false}
      className={`w-full h-full object-contain select-none transition-[filter] duration-200 ${imageFilterClass}`}
    />
  );

  const logoNode = (
    <div
      className="relative flex items-center justify-center shrink-0 bg-transparent"
      style={{ width: size, height: size, aspectRatio: "1/1" }}
      id="nexa-logo-container"
    >
      {logoImg}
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
          <span className={brandTextClass}>Imbris</span>
          <span className="text-[#C96A3D] font-black ml-[1px]">.</span>
        </div>
        <span className="text-[8px] font-bold uppercase tracking-[0.22em] text-slate-400 dark:text-slate-400 mt-0.5 leading-none">
          Intelligence
        </span>
      </motion.div>
    </div>
  );
}
