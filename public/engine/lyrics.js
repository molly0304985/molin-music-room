import { sectionMode } from './score.js';
// This module runs only in the page. It never participates in the Agent projection.
export function lyricWindow(score, index) {
    const bar = score.bars[index], section = score.sections.find(s => s.id === bar.sectionId);
    const current = bar.lyricCue ?? '';
    const next = score.bars.slice(index + 1).find(b => b.lyricCue?.trim() && b.lyricCue !== current)?.lyricCue ?? '';
    return { current: current || (sectionMode(section) === 'instrumental' ? '听他弹一会儿。' : '这一小节没有歌词提示。'), next, progress: `第 ${index + 1} / ${score.bars.length} 小节`, mode: sectionMode(section) };
}
