# DC 抵抗の増加をそろえた劣化シナリオ — #76 Phase 2-2

同じ試料に、接触喪失・クラック・interphase とその組み合わせを加えます。どのシナリオでも DC 抵抗が基準より同じだけ増えるように大きさを決め、スペクトルを重ねて比べます。DC 抵抗が同じでも周波数応答から機構を見分けられるか、どの周波数帯に違いが出るかを確かめるための順計算です。

## 基準とシナリオ

**基準**はタブの試料から次のように作ります。

- クラックを除き、両電極を全面接触にします。
- 電極モデルの gap と ε はそのまま使い、電極モデルがなければ gap = L/5000、ε = 1 とします。
- interphase は除きます。
- 電荷移動は各電極の設定を使い、なければ既定値にします。
- 端の補正は使いません。

劣化は**上部電極側だけ**に加えます。

| シナリオ                         | 加えるもの                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 接触喪失 `void`                  | 上部電極で接触を失う列。seed で選んだ塊（既定 3）から横に広げる                                              |
| クラック `crack`                 | 上部電極から深さ（既定は高さの 50 %）の行に、一続きの水平なクラック面。開口と物性は既定値（1 µm、ε = 1、空） |
| Interphase                       | 上部電極の接触部に interphase。面積比抵抗 r_A = d/σ を目標に合わせて解く（d と ε は既定値）                  |
| 接触喪失 + interphase            | 接触喪失が目標の 1/2 を受け持ち、残りを interphase が埋める                                                  |
| 接触喪失 + クラック + interphase | 接触喪失が 1/3、クラックが次の 1/3（累計 2/3）を受け持ち、残りを interphase が埋める                         |

目標の増加は ΔR = (増加率) × R_基準 です（R は Rs・CPE を除く試料の DC 抵抗）。

## 大きさの決め方

- 接触喪失とクラックは列や面の単位でしか増やせません。そのため、seed で決めた順に 1 つずつ増やしていく入れ子の列を作り、目標に最も近い数を選びます。接触を失う列やクラック面が増えても抵抗は下がりません（Rayleigh の単調性）。そのため、数は二分探索で求めます。経路が切れて ∞ になる数は選びません。
- interphase の r_A は連続量なので、目標に一致するまで解きます（Illinois 法）。上限は、接触部の面積で割った r_A/A_contact が残りの増加に等しくなる値です。interphase を加えると抵抗は少なくとも r_A/A_contact だけ増えるので（Thomson の原理）、この上限で解が挟まれます。
- 組み合わせの中の接触喪失とクラックは、次の段階の目標を超えない数から選びます。interphase は抵抗を足すことしかできないので、粗い格子で離散的な段階が目標を超えると、残りを埋められなくなるためです。
- 組み合わせでの割り当ては、**加える順序による一つの規約**です。機構どうしは相互作用するので、同じ試料の counterfactual（[counterfactuals.md](counterfactuals.md)）で求める Shapley 配分とは一致しません。

## 例

既定の 24 × 24 の試料に +30 % を与えた例です（A = 0.785 cm²、L = 0.5 mm、電極モデルなし、seed 1）。基準の R_DC は 319 Ω、目標の増加は 95.7 Ω でした。

| シナリオ                         | ΔR（目標比）   | 接触を失った列 | クラック面 | r_A        |
| -------------------------------- | -------------- | -------------- | ---------- | ---------- |
| 接触喪失                         | 80.0 Ω (0.84)  | 18 / 24        | —          | —          |
| クラック                         | 100.1 Ω (1.05) | —              | 13         | —          |
| Interphase                       | 95.7 Ω (1.00)  | —              | —          | 58.0 Ω cm² |
| 接触喪失 + interphase            | 95.7 Ω (1.00)  | 16             | —          | 9.17 Ω cm² |
| 接触喪失 + クラック + interphase | 95.7 Ω (1.00)  | 11             | 7          | 8.71 Ω cm² |

試料のみのスペクトルから求めた DRT は、次のようになりました。

- 基準のピークは 5 × 10⁶ Hz と 1.3 × 10⁴ Hz にありました。
- 接触喪失では、4 × 10⁵ Hz 付近に新しいピークが出ました。
- interphase では、3 × 10³ Hz 付近に新しいピークが出ました。
- クラックでは新しいピークは出ず、既存の 2 つのピークが大きくなりました。

この例では、接触を失った列が 18 列でも増加は目標に届きませんでした。19 列目で目標を大きく超えるため、18 列が最も近い数になっています。離散的なシナリオの ΔR は、表の目標比で確かめてください。

## 画面と操作

- パラメータ欄の「劣化シナリオ」ボタンでダイアログを開きます。
  - 入力は、増加率（%）、seed、接触喪失の塊の数、クラックの深さ（%）です。
  - 入力を変えると Worker で計算し直します。計算中は前の結果を薄く表示し、ダイアログを閉じると取り消します。
- ダイアログには、シナリオごとの R_DC、ΔR と目標比、接触を失った列、クラック面、r_A の表を出します。その下に、Nyquist、Bode、DRT、C′、ε′、σ′ を重ねて表示します（試料のみ。各図は CSV で保存できます）。
- 「タブとして追加」を押すと、6 つのシナリオを新しいプロセスとして、元のタブのプロセスの次に追加します。
  - 構造・接触マスク・電極の層・クラックの物性はシナリオのものを使い、パラメータと設定は元のタブを引き継ぎます。
  - 測定データとフィット結果は空です。
  - 各タブの構造は独立で、編集しても元のタブや他のシナリオは変わりません。
- CLI: `eis-voxel scenarios <project> [--tab …] [--increase 30] [--seed 1] [--clusters 3] [--depth 50] [--spectra]`
  - JSON は、シナリオごとの値、接触を失った列 `lostColumns`、クラックの行と列 `crack`、電極の設定を返します。`--spectra` を付けると、試料のスペクトルも加えます。
  - CSV はシナリオごとに 1 行で、`--spectra` を付けると縦長の形式になります。
- WebMCP: 読み取り専用の `compare_scenarios` です。

## 前提と限界

- 2D の断面モデルです。クラックも格子のほかの要素と同じく、積み重ねた L/H 個の体積それぞれに現れます。そのため、試料を貫く 1 本のクラックではなく、クラックの密度を表します。
- 接触喪失の列は DC では電流を運びません（gap は純粋な容量です）。電流が横に回り込むため、接触を失った列が多くならないと抵抗はあまり増えません。
- 劣化を上部電極側だけに加えるのは比較のための規約です。下部電極は基準のままです。

## 検証

`packages/core/tests/scenarios.test.ts` で次を確認しています。

- 成長の順序が列の並べ替えであること、塊が隣り合って広がること、seed で決まること
- 基準の性質（クラックなし、全面接触、電荷移動の扱い）
- 各シナリオに、意図した機構だけがあること。下部電極が変わらないこと
- interphase を含むシナリオが目標に 10⁻⁷ の精度で一致すること
- 接触喪失の数が最も近い数であること。単調性
- クラックが指定した行にあること
- 組み合わせの割り当ての順序
- 増加 0 と不正な入力の扱い

タブとして追加する処理は `apps/website/src/state/process.test.ts` で確認しています。CLI と WebMCP の結果がアプリの Worker と同じ値になることも、それぞれのテストで確認しています。

## English summary

The same sample gets contact loss (top-electrode columns grown from seeded clusters), a contiguous horizontal crack at a given depth, a top interphase, contact loss + interphase, and contact loss + crack + interphase. Each scenario is sized so that the sample's DC resistance rises by the same amount over a reference: no cracks, full contact on both electrodes, interphases removed, and charge transfer as set per electrode, else the default. The spectra are then overlaid.

Contact loss and cracks are discrete. They grow along a nested, seeded order, so the resistance never falls (Rayleigh monotonicity), and the count closest to the target is found by bisection. The interphase r_A is solved to the target by Illinois regula falsi, bracketed by the Thomson bound r_A/A_contact. In combinations the target is shared out by order of addition: contact loss takes 1/2, or contact loss 1/3 and the crack the next 1/3, and the interphase fills the rest. A discrete step in a combination never passes the goal of the step after it, so the interphase, which can only add resistance, always has a remainder to fill on coarse grids too. This allocation is a convention and is not the counterfactual Shapley share.

In the default 24 × 24 sample at +30 %, the DRT shows the following:

- Contact loss adds a peak near 4 × 10⁵ Hz.
- The interphase adds a peak near 3 × 10³ Hz.
- The crack adds no new peak but raises the existing ones.

**App.** The "Degradation scenarios" button in the parameter form opens a dialog with:

- the inputs: increase %, seed, number of clusters, crack depth %
- a table: R_DC, ΔR with its ratio to the target, lost columns, crack faces, r_A
- overlaid Nyquist, Bode, DRT, C′, ε′ and σ′ plots (sample only)

"Add as tabs" inserts the six scenarios as a new process after the source tab's process. The tabs keep the source's parameters and settings, with no data or fit.

**Command line and WebMCP.**

- CLI: `eis-voxel scenarios`
- WebMCP: `compare_scenarios`, read-only

Checks are in `packages/core/tests/scenarios.test.ts`.
