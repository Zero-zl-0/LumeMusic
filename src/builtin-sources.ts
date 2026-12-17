import type {
  PluginRecord,
  Platform,
  Quality,
  SourceMeta,
} from './core/source-engine/types'
import exclusiveV9Code from './builtin-sources/exclusive-v9.js?raw'
import qixianCode from './builtin-sources/qixian.js?raw'
import hywmusicCode from './builtin-sources/hywmusic.js?raw'
import kxhCode from './builtin-sources/kxh.js?raw'
import doubaoCode from './builtin-sources/doubao.js?raw'
import stellarwaveCode from './builtin-sources/stellarwave.js?raw'
import yuxiCode from './builtin-sources/yuxi.js?raw'
import yuningxiCode from './builtin-sources/yuningxi.js?raw'
import changqingCode from './builtin-sources/changqing.js?raw'

const all = ['128k', '320k', 'flac', 'hires'] as const
const three = ['128k', '320k', 'flac'] as const

function lx(
  id: string,
  name: string,
  version: string,
  author: string,
  homepage: string,
  abilities: Record<Platform, readonly Quality[]>,
): SourceMeta {
  const supportedPlatforms = Object.keys(abilities) as Platform[]
  const qualities = Array.from(new Set(Object.values(abilities).flat())) as Quality[]
  return {
    id,
    name,
    version,
    author,
    homepage,
    protocol: 'lx',
    supportedPlatforms,
    qualities,
    abilities: Object.fromEntries(
      Object.entries(abilities).map(([platform, list]) => [platform, [...list]]),
    ) as Partial<Record<Platform, Quality[]>>,
  }
}

export const builtinSources: PluginRecord[] = [
  {
    builtin: true,
    hash: 'b20e5d4edaa6f3d3598aca724e179043b40ce287605c8f22f6056061b9ddd266',
    code: exclusiveV9Code,
    meta: lx('lx.b519d7aff47d20fbeed7f18d', '独家音源', '9', 'w', '', {
      netease: all,
      qq: all,
      kugou: all,
      kuwo: all,
    }),
  },
  {
    builtin: true,
    hash: '42c54cfcee9519e5057bb08b9d56855b977d343f29c6867b1421c516e4922004',
    code: qixianCode,
    meta: lx(
      'lx.f4cdc140c1d3f97656a493e5',
      '栖弦Dev1.1.2蛊',
      '橘子·最后更新·2026-11-19',
      '未署名',
      '',
      { netease: all, qq: all, kugou: all, kuwo: all },
    ),
  },
  {
    builtin: true,
    hash: 'cc5150108b833a2e1d92a0d43cca7667e571055043c51bcfca1348cca610c681',
    code: hywmusicCode,
    meta: lx(
      'lx.12750ff29f6b4676972eb7e3',
      'HYWmusic_beta_公益测试',
      'v0.74.0',
      'Ryn',
      'https://github.com/Macrohard0001/HYWmusic_source',
      { netease: all, qq: all, kugou: all, kuwo: all },
    ),
  },
  {
    builtin: true,
    hash: '5c0fd239110e4835533d7f289ad895cae2ded3917af501db0650f08f592265ea',
    code: kxhCode,
    meta: lx('lx.f846e243f3d372dac5c23e58', 'K×H测试', '1.7.17', 'HYW & Koneko', 'Miao-moe', {
      netease: all,
      qq: all,
      kugou: all,
      kuwo: all,
    }),
  },
  {
    builtin: true,
    hash: 'c630fa29c6f7f1b7edd6b7a17b0e122cae475161d1e055d5082a8a250197f1c2',
    code: doubaoCode,
    meta: lx(
      'lx.05d60951622f3daaf620308c',
      '豆包定制[聚合音源]',
      '11.11 接口满编版',
      '豆包定制',
      '',
      { netease: three, qq: three, kugou: three, kuwo: three },
    ),
  },
  {
    builtin: true,
    hash: 'd186346cec8f813dc447bebcc4d5a29a5ad41f62c90102edb196d67cc870eaf2',
    code: stellarwaveCode,
    meta: lx(
      'lx.d1152eb30df1d0b56d03ef06',
      '星澜聚合音源 (StellarWave)',
      'v4.0.2',
      '星澜团队',
      'https://github.com/your-repo/StellarWave',
      { netease: three, qq: all, kugou: three, kuwo: all },
    ),
  },
  {
    builtin: true,
    hash: 'b45e05b8c043f0e715f9856ea400707bdf131b9c05b5014e1de9d0821a9972a7',
    code: yuxiCode,
    meta: lx('lx.a60b0e350e6b3401247808b2', '屿溪-终章', '0.0.0', '屿溪', '', {
      netease: all,
      qq: all,
      kugou: all,
      kuwo: all,
    }),
  },
  {
    builtin: true,
    hash: 'be5f3d96a2caa897cde7725915533d7dd13191fb4c7acbd3f7e2fd3128c61a6a',
    code: yuningxiCode,
    meta: lx(
      'lx.5bbef79b45440251c10fb7a8',
      'lx-玉宁熙-Pro',
      'v1.2.5',
      'ynx(2363768762)',
      '',
      { netease: all, qq: all, kugou: all, kuwo: all },
    ),
  },
  {
    builtin: true,
    hash: '48d5fed8b46344e9298d55427382ce573485a264a2ae287ed829e2f2548223e8',
    code: changqingCode,
    meta: lx(
      'lx.df829626eadecdfef5f687fd',
      '长青SVIP音源(二改修复版)',
      'v1.2.0',
      '作者不愿透露姓名',
      'TZB679',
      { netease: all, qq: three, kugou: all, kuwo: three },
    ),
  },
]

export const builtinSourceIds = new Set(builtinSources.map((source) => source.meta.id))
// Only the exact v1 preset can be identified as an untouched selection.
const previousDisabled = builtinSources
  .filter(
    (source) =>
      source.meta.id !== 'lx.b519d7aff47d20fbeed7f18d' &&
      source.meta.id !== 'lx.f4cdc140c1d3f97656a493e5',
  )
  .map((source) => source.meta.id)
export function upgradeDisabled(disabled: string[]) {
  const builtin = disabled.filter((id) => builtinSourceIds.has(id))
  return builtin.length === previousDisabled.length &&
    previousDisabled.every((id) => builtin.includes(id))
    ? disabled.filter((id) => !builtinSourceIds.has(id))
    : disabled
}
