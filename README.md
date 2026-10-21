# EIS Voxel Network

固体電解質内部の **粒界・void ネットワーク** を 2D voxel ネットワークで表し、インピーダンス (EIS) をシミュレーション・**圧力依存フィッティング**する Web アプリです。加圧・除圧のサイクルを過程ごとに分けて解析し、サマリーでまとめて比較できます。ビルド成果物は **単一の `index.html`** で、ダブルクリックで開けばオフラインで動きます（計算はすべてブラウザ内）。

[English](#english) is below.

## 機能

- **過程と圧力の 2 階層タブ**
  - 上段は過程（1st 加圧 / 1st 除圧 / 2nd 加圧 …）、下段はその過程の圧力タブ
  - 各タブで構造・パラメータ・測定データ・フィット結果を管理
  - **Σ サマリー** で全過程を統合し、過程ごとに色分けしてヒステリシスを表示
- **モデル図とお絵かき**: Bulk / Void をグリッド（点字ブロック風タイル）に描き、粒界は論文と同じく **voxel 間の境界** に描く
  - ペン・矩形・塗りつぶし、Undo/Redo
  - 粒界はグリッド線に沿ってドラッグ、または矩形で粒子の輪郭（全境界も可）を選択。粒界消去も同様
  - 「空隙の周囲に粒界」（初期値オン）: オンにした時と編集するたびに Void|Bulk の境界へ粒界を付け、Void|Void の境界から外す。電極側には付けない。オフでは自動生成でも空隙の周囲への自動挿入を行わない。既存の粒界は保持し、読み込むだけでは構造を書き換えない
  - 自動生成（正方形粒子 + 粒界ライン + 空孔）、電流密度マップ
- **下敷き画像**: jpg / png / svg / tiff（[UTIF.js](https://github.com/photopea/UTIF.js)）
  - 不透明度スライダー、前面 / 背面
  - **切り取り・X/Y 独立の拡大縮小・回転・位置合わせ**
  - 輝度で Void / 粒界 / Bulk に自動トレース
- **フィット**: ネットワーク全体を Levenberg–Marquardt で Web Worker 上でフィット
  - 上下限、fit / 固定、重み、周波数範囲、1σ 誤差
- **図**: ACS ガイドライン準拠（Arial, 3.25 in, 目盛り内向き・四辺ミラー、minor 目盛り）
  - ナイキスト（縦横比 1:1、**全体 / 円弧拡大の切替**）、ボード線図、DRT（緩和時間分布）
  - キャパシタンス C′、誘電率 ε′ᵣ、**導電率 σ′（見かけの σ_total / σ_bulk / σ_GB 付き）**
  - SVG（物理サイズ）/ 600 dpi PNG / CSV 出力、ドラッグでズーム、**図サイズ切替（標準 / 大 / 特大）**
- **材料プリセット**: LLZO, LATP, LLTO, Li6PS5Cl, β-Li3PS4, Li7P3S11, LGPS, Na3PS4, Li3YCl6, Li3InCl6, Li2ZrCl6（室温文献値の目安）
- dark / light / auto テーマ、日本語 / English、初回オンボーディング、デモプロジェクト（LLZO の加圧・除圧サイクル）

## モデル

Eckhardt et al. の nodal network を 2D で実装しています。

- 試料は上下の平行平板電極（面積 **A**）の間にあり、厚みは **L**
- 断面を辺長 **d** の正方形 voxel に分割し、各 voxel 中心にノードを置く。粒子は k×k voxel の正方形（`d = Dp / k`）
- 隣接ノード間の枝 = 2 つの半 voxel 素子の直列（+ 必要なら粒界）。各素子は `R = L/(σa)`, `C = ε₀εᵣa/L`

| 素子                                            | 長さ L | 断面積 a | 種類                 |
| ----------------------------------------------- | ------ | -------- | -------------------- |
| Bulk 半 voxel                                   | d/2    | d²       | R‖C (σ_bulk, ε_bulk) |
| Void 半 voxel                                   | d/2    | d²       | C (ε_void)           |
| 粒界（voxel 境界、または k×k 粒子間の自動粒界） | δ      | d²       | R‖C (σ_GB, ε_GB)     |
| 旧形式の粒界 voxel（層を横切る）                | δ/2    | d²       | R‖C (σ_GB, ε_GB)     |
| 旧形式の粒界 voxel（層に沿う）                  | d/2    | δ·d      | R‖C (σ_GB, ε_GB)     |

- 粒界は Eckhardt et al. (2021) Fig. 1c/d と同じく **voxel 間の境界** に置きます。両側が Bulk の境界、および Bulk と Void の境界では、2 つの半 voxel 素子の間に厚み δ の粒界素子が直列に入ります（Void 同士の境界には入りません）。粒界の割合は Bulk|Bulk の境界だけで数えます。粒界に沿う方向の伝導は無視します
- 旧形式（1 セル幅の粒界 voxel）も読み込んで計算できます。エディタの「境界に変換」で、1 本の粒界ラインを 1 枚の境界に変換します
- 電極側の void は容量的に振る舞い、低周波でコンストリクション（電流集中）が現れます
- 描画したグリッドを代表体積とみなし、`Z = Z_grid · (L / H_eff) · (W_eff · d) / A` で試料寸法にスケール（奥行きは d）
- 全インピーダンス `Z = R_s + Z_sample + 1/(Q (jω)^n)`（ブロッキング電極 CPE は任意）
- 周波数ごとに複素対称バンド行列を LDLᵀ 分解して解きます（24×24 グリッド・65 周波数で約 25 ms）

### 巨視的な量と導電率

- `R_total`: 試料の DC 抵抗、`σ_total = L / (R_total A)`
- `R_bulk`: 粒界を除いた（横切りは抵抗 0、沿う方向は絶縁）ネットワークの DC 抵抗。void による迂回を含む。`σ_bulk = L / (R_bulk A)`（見かけ）
- `R_GB = R_total − R_bulk`、`σ_GB = L / (R_GB A)`（見かけ）、`C_geo = ε₀ ε_bulk A / L`
- 導電率スペクトル `σ′(f) = (L/A)·Re(1/Z)`
- 見かけの σ_bulk / σ_GB（試料全体の巨視量）と、フィットした voxel の σ_bulk / σ_GB（微視的な材料定数）は区別して表示します

電極間に抵抗経路がない構造（全 Void や試料を横断する Void 層など）では、`R_total = ∞`、`σ_total = 0` です。抵抗差から粒界成分を定義できない場合は欠測表示にします。接続している構造の DC 抵抗は低周波（10⁻⁷ Hz）で近似します。

### フィットで決まるもの・決まらないもの

次の組はスペクトルが厳密に変わらないため、全員を同時にフィットしても一意に決まりません（面の粒界のとき）。

| 同時に自由にした組 | 変換                 | 対処             |
| ------------------ | -------------------- | ---------------- |
| δ, σ_GB, ε_GB      | 3 つを同じ倍率       | δ を固定         |
| D_p, σ_GB, ε_GB    | 粒径と粒界物性の交換 | D_p を固定       |
| D_p, δ             | 2 つを同じ倍率       | 顕微鏡観察で固定 |
| A, L               | L/A だけが効く       | 試料寸法で固定   |

- フィット前に、該当する組を警告します
- フィット後は、ヤコビアンの特異値から条件数と決まらない組を表示し、その組のパラメータの誤差は「未決定」とします。誤差は擬似逆行列による共分散から求めます
- 粒界は、仮定した δ に依存しない**面積比抵抗** r_GB^A = δ/σ_GB [Ω cm²] と**面積比容量** c_GB^A = ε₀ε_GB/δ [µF cm⁻²] を、誤差とともに表示します。σ_GB と ε_GB は、δ を外部情報で決めたときの換算値です。δ を固定すると、σ_GB、ε_GB のフィット（対数スケール）は r_GB^A、c_GB^A のフィットと同じになります
- δ、D_p、A、L は既定で固定です。外部測定の値を入れてください

### DRT

区分定数 γ(ln τ) + 2 階微分 Tikhonov 正則化 + 非負制約（fast NNLS）。ブロッキング電極の直列容量を同時に推定します。λ は各タブで変更できます。

### ナイキストの円弧表示

円弧の終端は、モデルの `R_s + R_total` と測定データから推定した終端の大きい方とします。測定データの終端は、最低周波数側から −Z″ が減少し続ける区間（電極のテール）を辿り、その極小点から推定します。終端の 1.15 倍をきりのよい目盛りに切り上げ、縦横比 1:1 のまま拡大します（フィット前にモデルと測定の円弧がずれていても、どちらも切れません）。片方しか求められない場合はその値を使います。テールしか測定されておらず、モデルからもデータからも終端を判定できない場合は、円弧切替を無効にして全体を表示します。全体 / 円弧を切り替えるとドラッグズームは解除されます。

## 使い方

1. 右上の **?** でツアーを表示。**デモ** で LLZO の加圧4点（25 / 75 / 150 / 300 MPa）と除圧3点（150 / 75 / 25 MPa）を読み込めます
2. 上段の過程タブを選ぶ（**＋ 過程** で 1st 加圧 → 1st 除圧 → 2nd 加圧 … を追加）
3. 下段の圧力タブで微細構造を描く（または SEM 画像を下敷きにして **調整…** で切り取り・拡大縮小・回転し、トレース）
4. **EIS データを読み込む**（CSV / TXT / BioLogic .mpt。f, Z′, Z″ の列を自動判定、−Z″ も自動で符号反転）
5. 材料プリセットを選び、パラメータの値・Fit・上下限を設定して **フィット**
6. **＋** で次の圧力を追加（直前タブの構造・パラメータを引き継ぐ。除圧の過程では圧力を下げる方向に追加）
7. **Σ サマリー** で導電率・抵抗・誘電率・void 率などを圧力に対して比較（過程ごとに表示 on/off）。CSV / 図を出力

プロジェクトはブラウザ（localStorage）に自動保存されます。**保存 / 開く** で JSON ファイルとして保管できます。

**過程を複製** で、その過程の全圧力タブ・測定データ・構造・フィット結果を独立したコピーとして複製できます。

構造・パラメータ・測定データ・フィット条件を編集すると、古いフィット結果と誤差表示を解除します。読込時に不正なグリッド・データ配列・保存値を検出した場合は、現在のプロジェクトを保持してエラーを表示します。自動保存が読み込めない場合はバックアップとして残し、ダウンロードできます。容量・誘電率・導電率の図と CSV は符号を保持し、0 以下の値を含む図では縦軸を線形に切り替えます。

### データ形式の例

```csv
freq/Hz,Re(Z)/Ohm,-Im(Z)/Ohm
7000000,52.1,30.4
...
```

ヘッダがなければ先頭 3 列を f, Z′, Z″ とみなします。

### プロジェクトファイル（v2）

```jsonc
{
  "version": 2,
  "name": "…",
  "processes": [{ "id": "p…", "kind": "load", "cycle": 1, "label": "" }],
  "tabs": [
    {
      "id": "t…",
      "processId": "p…",
      "pressure": 100,
      "structure": { "nx": 24, "ny": 24, "cells": "0200…", "edges": "0010…" },
      "specs": {},
      "data": {},
      "result": {},
      "underlay": {
        "src": "data:…",
        "transform": {
          "crop": { "x": 0, "y": 0, "w": 1, "h": 1 },
          "scaleX": 1,
          "scaleY": 1,
          "rotation": 0,
          "offsetX": 0,
          "offsetY": 0,
        },
      },
    },
  ],
  "active": "t…",
  "activeProcess": "p…",
}
```

- `cells` は 1 セル 1 文字（`0` = Bulk、`1` = 旧形式の粒界、`2` = Void、上の行から）
- `edges` は voxel 境界ごとに 1 文字（`1` = 粒界）。横に並ぶ境界 (nx−1)·ny 本（行ごと）、続けて縦に並ぶ境界 nx·(ny−1) 本
- パラメータは SI 単位で保存
- v1（過程なし）のファイルは読込時に「1st 加圧」1 つへ自動移行します

## 開発

[Vite+](https://viteplus.dev/)（`vp`）と pnpm を使います。

```bash
vp install
vp run dev        # 開発サーバー (apps/website)
vp check          # format, lint, type check
vp run -r test    # テスト
vp run build      # 単一 HTML → apps/website/dist/index.html
```

- `apps/website` — React UI（`vite-plugin-singlefile` で JS/CSS/Worker をインライン化）
- `packages/core` — ソルバ、フィット、DRT、パーサ、プリセット（UI 非依存、テストあり）

CI（GitHub Actions）で check / test / build を実行し、ビルドした `index.html` を artifact として保存します。

## English

EIS Voxel Network simulates and fits the impedance of solid electrolytes whose grain boundaries and voids form a network, using the 2D voxel nodal network of Eckhardt et al. It is built for **pressure-dependent** studies: measurements are organised as **processes** (1st loading, 1st unloading, 2nd loading, …), each holding one tab per stack pressure, and the **Σ Summary** combines all processes. The build is a single offline `index.html`; all computation runs in the browser.

**Model.**

- The sample (area A, thickness L) sits between two parallel-plate electrodes.
- Its cross-section is a grid of square voxels (bulk or void) with one node per voxel.
- Neighbouring nodes are joined by half-voxel R‖C elements, `R = L/(σa)`, `C = ε₀εᵣa/L`; voids are capacitors only.
- As in Eckhardt et al. (2021), grain boundaries sit on the faces between voxels: a boundary face between two bulk voxels, or between a bulk voxel and a void, adds a δ-thick R‖C element. Draw them by dragging along the grid lines or by outlining grains with a rectangle. With **GB around voids** (on by default), enabling it or editing puts a boundary on each void–bulk face and removes those between voids; faces towards the electrodes get none. When off, generation also skips pore lining. Existing boundaries are retained when switching it off, and loading a project alone never rewrites its structure.
- The grid is scaled to the sample as a representative volume.
- A series resistance and an optional blocking-electrode CPE complete the circuit.

**Workflow.**

1. Pick or add a process.
2. Draw the microstructure in a pressure tab. You can trace a cropped, scaled and rotated SEM image.
3. Load a spectrum (CSV / TXT / BioLogic .mpt), choose a material preset and set the fitted parameters and bounds.
4. Press **Fit**.
5. Figures: Nyquist (1:1, full or arc view), Bode, DRT, capacitance, permittivity and conductivity. The conductivity figure also shows the apparent σ_total, σ_bulk and σ_GB. Figures follow the ACS guidelines and export as SVG, 600 dpi PNG or CSV.
6. The summary plots fitted and apparent quantities against pressure, coloured by process. Loading is filled, unloading is open, so hysteresis is visible.

**Apparent conductivities.**

- `σ_total = L/(R_total A)`.
- `σ_bulk = L/(R_bulk A)`, where `R_bulk` is the DC resistance with grain boundaries removed (voids still force detours).
- `σ_GB = L/(R_GB A)` with `R_GB = R_total − R_bulk`.
- These are macroscopic values. The fitted voxel σ_bulk and σ_GB are microscopic material constants.

**What a fit can determine.** With face boundaries the spectrum is exactly unchanged when (δ, σ_GB, ε_GB) or (D_p, δ) are scaled together, when grain size is traded for boundary properties via (D_p, σ_GB, ε_GB), and when only L/A is kept. Freeing a whole group is flagged before the fit. After the fit, the singular values of the Jacobian give a condition number and the parameter sets the data cannot resolve. Their errors read "not determined"; the others come from a pseudo-inverse covariance. The δ-independent **area-specific** boundary resistance r_GB^A = δ/σ_GB and capacitance c_GB^A = ε₀ε_GB/δ are reported with errors; σ_GB and ε_GB follow from them once δ is fixed from independent information. δ, D_p, A and L are fixed by default.

**Projects** are autosaved in the browser and can be saved and opened as JSON (format v2 above; v1 files migrate automatically).

## 参考文献 / References

- J. K. Eckhardt et al., “Understanding the Impact of Microstructure on Charge Transport in Polycrystalline Materials Through Impedance Modelling”, _J. Electrochem. Soc._ **168**, 090516 (2021). doi:10.1149/1945-7111/ac1cfe
- J. K. Eckhardt et al., “Interplay of Dynamic Constriction and Interface Morphology between Reversible Metal Anode and Solid Electrolyte in Solid State Batteries”, _ACS Appl. Mater. Interfaces_ **14**, 35545–35554 (2022). doi:10.1021/acsami.2c07077
