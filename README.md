# EIS Voxel Network

固体電解質内部の **粒界・void ネットワーク** を 2D voxel ネットワークで表し、インピーダンス (EIS) をシミュレーション・**圧力依存フィッティング**する Web アプリです。ビルド成果物は **単一の `index.html`** で、ダブルクリックで開けばオフラインで動きます（計算はすべてブラウザ内）。

2D voxel-network impedance simulation and pressure-dependent fitting for solid electrolytes with grain boundaries and voids. Ships as one self-contained HTML file.

## 機能

- **モデル図とお絵かき**: Bulk / 粒界 / Void をグリッド（点字ブロック風タイル）に描画。ペン・矩形・塗りつぶし、Undo/Redo、自動生成（正方形粒子 + 粒界ライン + 空孔）
- **下敷き画像**: jpg / png / svg / tiff（[UTIF.js](https://github.com/photopea/UTIF.js)）を不透明度スライダー付きで重ね、輝度でトレース
- **圧力タブ**: 圧力ごとに構造・パラメータ・測定データ・フィット結果を管理。**Σ サマリー** で圧力依存を比較
- **フィット**: ネットワーク全体を Levenberg–Marquardt（上下限、fit/固定、重み、周波数範囲、1σ 誤差）で Web Worker 上でフィット
- **図**（ACS ガイドライン準拠: Arial, 3.25 in, 目盛り内向き・四辺ミラー、minor 目盛り）
  - ナイキスト（縦横比 1:1）、ボード線図、DRT（緩和時間分布）、キャパシタンス C′、誘電率 ε′ᵣ
  - SVG（物理サイズ）/ 600 dpi PNG / CSV 出力、ドラッグでズーム
- **材料プリセット**: LLZO, LATP, LLTO, Li6PS5Cl, β-Li3PS4, Li7P3S11, LGPS, Na3PS4, Li3YCl6, Li3InCl6, Li2ZrCl6（室温文献値の目安）
- dark / light / auto テーマ、日本語 / English、初回オンボーディング、デモプロジェクト

## モデル

Eckhardt et al. の nodal network を 2D で実装しています。

- 試料は上下の平行平板電極（面積 **A**）の間にあり、厚みは **L**
- 断面を辺長 **d** の正方形 voxel に分割し、各 voxel 中心にノードを置く。粒子は k×k voxel の正方形（`d = Dp / k`）
- 隣接ノード間の枝 = 2 つの半 voxel 素子の直列（+ 必要なら粒界）。各素子は `R = L/(σa)`, `C = ε₀εᵣa/L`

| 素子                         | 長さ L | 断面積 a | 種類                 |
| ---------------------------- | ------ | -------- | -------------------- |
| Bulk 半 voxel                | d/2    | d²       | R‖C (σ_bulk, ε_bulk) |
| 粒界 voxel（層を横切る）     | δ/2    | d²       | R‖C (σ_GB, ε_GB)     |
| 粒界 voxel（層に沿う）       | d/2    | δ·d      | R‖C (σ_GB, ε_GB)     |
| Void 半 voxel                | d/2    | d²       | C (ε_void)           |
| k×k 粒子間の自動粒界（任意） | δ      | d²       | R‖C (σ_GB, ε_GB)     |

- 粒界 voxel は描画上 1 セル幅ですが、物理的には **厚み δ の層** として扱います（横切る/沿うは近傍から自動判定）
- 電極側の void は容量的に振る舞い、低周波でコンストリクション（電流集中）が現れます
- 描画したグリッドを代表体積とみなし、`Z = Z_grid · (L / H_eff) · (W_eff · d) / A` で試料寸法にスケール（奥行きは d）
- 全インピーダンス `Z = R_s + Z_sample + 1/(Q (jω)^n)`（ブロッキング電極 CPE は任意）
- 周波数ごとに複素対称バンド行列を LDLᵀ 分解して解きます（24×24 グリッド・65 周波数で約 25 ms）

### 巨視的な量

- `R_total`: 試料の DC 抵抗、`σ_total = L / (R_total A)`
- `R_bulk`: 粒界を除いた（横切りは抵抗 0、沿う方向は絶縁）ネットワークの DC 抵抗。void による迂回を含む
- `R_GB = R_total − R_bulk`（見かけの粒界抵抗）、`C_geo = ε₀ ε_bulk A / L`

電極間に抵抗経路がない構造（全 Void や試料を横断する Void 層など）では、`R_total = ∞`、`σ_total = 0` です。抵抗差から粒界成分を定義できない場合は欠測表示にします。接続している構造の DC 抵抗は低周波（10⁻⁷ Hz）で近似します。

### DRT

区分定数 γ(ln τ) + 2 階微分 Tikhonov 正則化 + 非負制約（fast NNLS）。ブロッキング電極の直列容量を同時に推定します。λ は各タブで変更できます。

## 使い方

1. 右上の **?** でツアーを表示。**デモ** で LLZO の圧力シリーズ（4 圧力）を読み込めます
2. 圧力タブで微細構造を描く（または SEM 画像を下敷きにトレース）
3. **EIS データを読み込む**（CSV / TXT / BioLogic .mpt。f, Z′, Z″ の列を自動判定、−Z″ も自動で符号反転）
4. 材料プリセットを選び、パラメータの値・Fit・上下限を設定して **フィット**
5. **＋** で次の圧力を追加（直前タブの構造・パラメータを引き継ぎ）
6. **Σ サマリー** で伝導率・抵抗・誘電率・void 率などを圧力に対して比較、CSV / 図を出力

プロジェクトはブラウザ（localStorage）に自動保存されます。**保存 / 開く** で JSON ファイルとして保管できます。

構造・パラメータ・測定データ・フィット条件を編集すると、古いフィット結果と誤差表示を解除します。読込時に不正なグリッド・データ配列・保存値を検出した場合は、現在のプロジェクトを保持してエラーを表示します。容量・誘電率の図と CSV は符号を保持し、0 以下の値を含む図では縦軸を線形に切り替えます。

### データ形式の例

```csv
freq/Hz,Re(Z)/Ohm,-Im(Z)/Ohm
7000000,52.1,30.4
...
```

ヘッダがなければ先頭 3 列を f, Z′, Z″ とみなします。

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

## 参考文献

- J. K. Eckhardt et al., “Understanding the Impact of Microstructure on Charge Transport in Polycrystalline Materials Through Impedance Modelling”, _J. Electrochem. Soc._ **168**, 090516 (2021). doi:10.1149/1945-7111/ac1cfe
- J. K. Eckhardt et al., “Interplay of Dynamic Constriction and Interface Morphology between Reversible Metal Anode and Solid Electrolyte in Solid State Batteries”, _ACS Appl. Mater. Interfaces_ **14**, 35545–35554 (2022). doi:10.1021/acsami.2c07077
