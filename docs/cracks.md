# クラック面の規約 — #76 Phase 1-1

Li/固体電解質界面の劣化（#76）の最初の段階として、粒界とは独立した「クラック面」を voxel 間の面に置けるようにしました。この文書は、クラックの電気的なモデル、代表体積での扱い、統計量の意味と限界を記録します。

## モデル

- クラックは voxel 間の面に付く印です。粒界（`edges`）とは別の層（`cracks`）で、面の並びは粒界と同じです（横に並ぶ面 (nx−1)·ny 本を行ごと、続けて縦に並ぶ面 nx·(ny−1) 本）。
- クラックのある面を横切る枝には、面積比インピーダンス

  `z_A = w / (σ_c + jωε₀ε_c)`　[Ω·m²]

  の薄層を、面の面積 d² で割って直列に加えます。素子は `R = w/(σ_c d²)` と `C = ε₀ε_c d²/w` の並列です。粒界の δ 素子と同じく、voxel の厚さ換算の外へ足す薄層近似です。

- 粒界の面にクラックを置くと、粒界素子とクラック素子が直列になります。新しく描いたクラックの面に、粒界を自動で付けることはしません。「空隙の周囲に粒界」の規則もクラックを変えません。
- Bulk|Void や Void|Void の面にも置けます。どの面でも同じ直列の薄層です。
- 開口 w、比誘電率 ε_c、導電率 σ_c はタブごとの値で、そのタブのすべてのクラック面に共通です。既定は w = 1 µm、ε_c = 1、σ_c = 0（空のクラック）です。
- w = 0 はクラックなしの極限です（素子を置かず、クラックのない構造と同じスペクトル）。
- σ_c = 0 のクラックは容量だけなので、直流を通しません。電流の向きを横切って幅全体をふさぐと直流経路がなくなり、R_total は ∞ になります。高周波では有限のインピーダンスです。途中で切れたクラックでは電流が迂回し、R は増えますが有限です。
- z_A は w/σ_c と w/ε_c だけで決まります。w と (σ_c, ε_c) は独立に決まらないので、フィットするときはどれかを外部情報で固定します。この段階ではクラックの値をフィット対象に含めません（#76 Phase 2 で扱います）。
- クラックの開口 w は voxel 寸法とは独立なので、試料中のクラック素子は 1/D_p に比例します（D_p を小さくすると、厚さ L に入るクラックの段数が増えます）。このため、開いたクラックがあると (D_p, δ) と (D_p, σ_GB, ε_GB) の不変性は成り立たず、フィット前の非識別性の警告にも出しません。(δ, σ_GB, ε_GB) と (L, A) の不変性は保たれます。

## 代表体積での扱い

描いたグリッドは代表体積で、試料の厚さ方向に L/H 段、幅方向に A/(W·d) 列として換算します（`S = (L/H)(W·d/A)`）。グリッド内のクラックも、ほかの要素と同じく各段に繰り返して現れます。グリッドを横切る 1 本のクラックは「試料を 1 本のクラックが貫く」ことではなく、「厚さ H ごとに 1 本ある」クラックの分布を表します。

試料中にクラックが 1 本だけある場合や、電極界面だけにある場合は、この規約で表せません。電極界面の局所的な層は Phase 1-2（接触パッチごとの interphase と電荷移動）で、実寸のまま加える方式として扱います。

## 巨視的な量

- R_bulk は粒界を取り除いた網の直流抵抗ですが、クラックは取り除きません。クラックの寄与は見かけの σ_bulk に入り、R_GB = R_total − R_bulk には入りません。クラックだけがある構造では R_GB ≈ 0 です。
- 空のクラックが直流経路を断つと、R_total と R_bulk はともに ∞ です。

## 統計量

クラックパネル・モデルの説明・サマリーには、2D 断面の統計を出します。

| 量                 | 意味                                                            |
| ------------------ | --------------------------------------------------------------- |
| 面数               | クラックのある面の数                                            |
| 電流を横切る向き   | 縦に並ぶ面（上下の voxel の間）の数。電流をさえぎる向き         |
| 電流に沿う向き     | 横に並ぶ面（左右の voxel の間）の数。電流をほとんどさえぎらない |
| 幅方向の投影遮断率 | 横切る向きのクラック面を 1 つ以上含む列の割合                   |
| 長さ               | 面数 × d（断面上の長さ）                                        |

2D 断面は奥行き方向に一様な strip 構造に相当します。面数と長さは断面上の量で、3D のクラック面積・体積率・連結性を直接は表しません。

## 保存・編集

- プロジェクトファイルでは、構造の `cracks`（`edges` と同じ 0/1 の文字列、クラックがあるときだけ）と、タブの `crack: { width, eps, sigma }` に保存します。クラックのない構造は従来と同じ形式で保存し、旧ファイルはそのまま読めます。値が不正なファイル（文字列の長さ違い、w < 0、ε_c ≤ 0、σ_c < 0）は読込時にエラーにします。
- クラックの面や値を変えると、そのタブのフィット結果を無効にします。次の圧力タブへの引き継ぎ・複製でもクラックと値を写します。
- エディタでは「クラック」（キー c）と「クラック消去」（キー x）で、粒界と同じくグリッド線に沿ったドラッグか矩形で描きます。Undo/Redo の対象です。画像トレースでは、中間の輝度を粒界の代わりにクラックとして取り込めます。
- 構造の操作（リサイズ、Void 追加、代表体積の切り出し、旧 GB セルの変換、空隙の周囲の規則）はクラックを保持します。モデル全体を置き換える「クリア」「自動生成」「画像トレース」はクラックも消します（Undo で戻せます）。
- WebMCP では `update_voxels` の `crack_faces` で面を、`set_crack_properties` で値を変更します。

## 検証

`packages/core/tests/crack.test.ts` で次を確認しています。

- 幅全体をふさぐ層状クラック: `Z = Z_平板(L) + Z_平板(w·L/H)` の解析解と一致（L/H 段の繰り返しを含む）
- 粒界の面のクラック: 粒界素子との直列
- w = 0: クラックのない構造と同じスペクトル
- 空のクラックで幅全体をふさぐ: 直流経路なし（R_total = ∞）、高周波では有限
- 途中で切れたクラック: 迂回により R が増え、有限
- 電流に沿うクラックは影響せず、横切るクラックは影響する
- クラックだけの構造で R_GB ≈ 0、R_bulk が増える
- 統計量と、構造操作でのクラックの保持

## English summary

Cracks are a separate face layer (`cracks`, indexed like `edges`). Each cracked face adds a thin layer `z_A = w/(σ_c + jωε₀ε_c)` per face area d² in series on the branch that crosses it, outside the voxel thickness. On a grain-boundary face it is in series with the GB element. New cracks never add GB faces automatically. Opening w, permittivity ε_c and conductivity σ_c are per tab and shared by all cracks in the tab (default: 1 µm, 1, 0). w = 0 is the no-crack limit. An empty crack (σ_c = 0) blocks DC, so a full-width crack gives R_total = ∞. Only w/σ_c and w/ε_c matter, so these properties are fixed (not fitted) in this phase.

Like every grid element, a crack recurs in each of the L/H stacked representative volumes. It therefore represents a crack density (one per height H), not a single crack through the sample. Single or electrode-local layers belong to Phase 1-2, which adds them in physical size. Cracks stay in the R_bulk network, so they count in the apparent σ_bulk, not in R_GB.

Statistics (faces, perpendicular/parallel to the current, projected blocking fraction, length = faces·d) are 2D cross-section quantities; they are not 3D crack areas or volume fractions. Projects store `structure.cracks` (only when present) and `tab.crack`. Editing cracks or their properties invalidates the fit, and copies to the next pressure tab carry them. WebMCP edits cracks through `update_voxels.crack_faces` and `set_crack_properties`.
