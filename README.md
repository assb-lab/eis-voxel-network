# EIS Voxel Network

固体電解質内部の **粒界・void ネットワーク** を 2D voxel ネットワークで表し、インピーダンス (EIS) をシミュレーション・**圧力依存フィッティング**する Web アプリです。加圧・除圧のサイクルを過程ごとに分けて解析し、サマリーでまとめて比較できます。ビルド成果物は **単一の `index.html`** で、ダブルクリックで開けばオフラインで動きます（計算はすべてブラウザ内）。

[English](#english) is below.

![微細構造エディタとEISスペクトルを表示したデモ画面 / Demo workspace with the microstructure editor and EIS spectra](docs/images/demo-workspace.jpg)

組み込みの LLZO 風デモ（合成データ）を表示した画面です。左で粒界・void の構造を編集し、右でフィット前のモデルと合成スペクトルを比較しています。実測データではありません。

## 機能

- **過程と圧力の 2 階層タブ**
  - 上段は過程（1st 加圧 / 1st 除圧 / 2nd 加圧 …）、下段はその過程の圧力タブ
  - 各タブで構造・パラメータ・測定データ・フィット結果を管理
  - **Σ サマリー** で全過程を統合し、過程ごとに色分けしてヒステリシスを表示
- **モデル図とお絵かき**: Bulk / Void をグリッド（点字ブロック風タイル）に描き、粒界は論文と同じく **voxel 間の境界** に描く
  - ペン・矩形・塗りつぶし、Undo/Redo
  - 粒界はグリッド線に沿ってドラッグ、または矩形で粒子の輪郭（全境界も可）を選択。粒界消去も同様
  - 「空隙の周囲に粒界」（初期値オン）: オンにした時と編集するたびに Void|Bulk の境界へ粒界を付け、Void|Void の境界から外す。電極側には付けない。オフでは自動生成でも空隙の周囲への自動挿入を行わない。既存の粒界は保持し、読み込むだけでは構造を書き換えない
  - **クラック面**: 粒界とは別に voxel 間の面へ描き、開口 w・ε_r・σ をタブごとに設定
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

電極間に抵抗経路がない構造（全 Void や試料を横断する Void 層など）では、`R_total = ∞`、`σ_total = 0` です。抵抗差から粒界成分を定義できない場合は欠測表示にします。接続している構造の DC 抵抗は、抵抗を持つ素子の容量を開放して求めます。時定数の長い緩和（たとえば r_ct·c_dl が大きい電荷移動）でも DC の極限になります。

### 圧力間の共有フィット

サマリーの「圧力間の共有フィット」で、選んだタブ（測定データあり）をまとめてフィットします。

- パラメータごとに選びます
  - **共有**: 全タブで 1 つの値（既定は σ_bulk、ε_bulk、σ_GB、ε_GB）
  - **タブごと**: 各タブの値（既定は R_s、Q、n）
  - **固定**: 各タブの値のまま（L など）
- 構造・周波数範囲・重みは各タブのものを使います
- 共有した値と誤差、面積比量、条件数と決まらない組、タブごとの残差二乗和（共有と個別）を表示します
- 共有した局所物性で各タブを説明できるか、個別フィットとの残差を比較します。電極もタブごとに変わるので、良く合うことだけで構造が唯一の原因とは確定できません
- 「各タブに反映」で値を各タブへ書き込み、取り消すこともできます
- 共有パラメータの初期値と範囲は、最初に選んだタブのものを使います

設定・対象タブ・モデル入力を変えた後は古い共有フィットを反映できず、再計算が必要です。δがタブ別、または固定値が異なる場合は、面積比量とδを含めた共分散による誤差をタブ別に表示します。

### 代表体積の確認

「モデルの解説」の「代表体積の確認」で、グリッド全体と 4 つの象限（Nx/2 × Ny/2）の σ_total、σ_bulk(見かけ)、σ_GB(見かけ) を同じ換算で比べます。

- 相対差（象限平均 − 全体）/ 全体と、象限間のばらつき（変動係数）を表示します。奇数サイズでは中央の行・列を除き、自動粒界の位置は元のグリッドから保持します。サイズ依存の目安で、より大きい領域での収束の保証ではありません
- 判定は、5% 以内なら収束、5〜20% なら境界的、20% 超なら未収束です
- 導通しない象限があれば、パーコレーションで伝導が決まっていることを警告します
- 描いた構造や画像トレースにも、そのまま使えます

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

- **全セル / 試料** を圧力タブとサマリーで切り替えます。既定は全セル、選択はブラウザに保存します。CSV / SVG / PNG のファイル名にも `cell` / `sample` を付けます。
- 全セルは電極 CPE を含みます。n < 1 の CPE は長時定数側にも分布を生むため、大きな DRT ピークだけを試料の緩和抵抗と解釈できません。
- 試料モードでは、モデルは `R_s` と CPE を含めずに計算します。測定データは**現在のモデル値**の `R_s + Z_CPE` を測定周波数ごとに差し引いた「測定（モデル補正）」です。独立測定で電極を分離した結果ではなく、補正値の不確かさも DRT に伝播していません。ナイキスト・誘電率など他の図は全セルのままです。

### 電極の接触マスクと独立した界面空隙

「独立した界面接触マスクを使用」を有効にすると、上下の電極ごとに列単位の接触・非接触、δ_gap、ε_gapを設定できます。非接触部は面積A/nxの平板容量で、試料厚さLと独立です。δ_gap = 0 の列は電気的に接触なので、接触として表示・集計します。接触率は内部のVoid率と分けて表示し、サマリーCSVには上下それぞれのδ_gap、ε_gap、列ごとの接触（1/0）も出力します。旧形式のGBセルがある構造では列の実幅と A/nx が合わないため、警告を表示します。モデル図・SVG/PNGには非接触部を赤枠で示します。新しい列は接触としてリサイズし、保存・複製・次の圧力タブにも引き継ぎます。マスク変更で古いフィット結果を無効化します。

既定は無効で、旧データの結果は保持します。有効化時だけδ_gapの初期値をL/5000とし、その後Lを変えても自動変更しません。δ_gapとε_gapは外部情報で与える固定値です。接触マスクの再分配はDRTの「試料」モードにも含み、一括Rs・CPEだけを除きます。[解析解と原著図6・7の傾向検証](docs/contact-validation.md) を記録しています。

### 接触部の interphase と電荷移動

接触マスクを使うと、上下の電極ごとに接触部（各列の面積 A/nx）へ interphase `z_A = d/(σ + jωε₀ε_r)` と電荷移動 `z_A = 1/(1/r_ct + jωc_dl)` を独立に加えられます（既定は off）。非接触の列には加えません。interphase だけは、剥離後も残る層として gap と直列にもできます。これらは物理単位で一度だけ加えるので、L に比例しません。電荷移動は一括の電極 CPE とは別の素子で、両方を使うと二重計上の注意を出します。

巨視的な量は `R_total = R_bulk + R_GB + R_iface` に分けます。R_bulk と R_GB は界面層を除いた網から求め、R_iface は電流の再分配を含みます。interphase は d/σ と ε/d だけが効くため、面積比の r_A と c_A も表示します。値は固定入力で、フィットは #76 Phase 2 で扱います。詳細と解析解による検証は [docs/electrode-interface.md](docs/electrode-interface.md) にあります。

### 劣化機構を除いたときの DC 抵抗（counterfactual）

粒界・クラック・接触喪失・interphase・電荷移動のうち試料にある機構について、その部分集合を除いた状態の DC 抵抗をすべて計算し、タブの巨視的な量の下に表で示します。機構ごとに「これだけ除く」「これだけ残す」の変化、除く順序で平均した Shapley 配分、順序による範囲を出し、相互作用も示します。機構どうしは相互作用するので（たとえば接触部が減ると interphase の抵抗が増える）、抵抗の増加を独立な和に分けられるとは限りません。内部の Void は微細構造として残します。詳細は [docs/counterfactuals.md](docs/counterfactuals.md) にあります。

### DC 抵抗の増加をそろえた劣化シナリオ

パラメータ欄の「劣化シナリオ」で、タブの試料に接触喪失・クラック・interphase とその組み合わせを加えます。どのシナリオでも DC 抵抗が基準（クラックなし、全面接触）より同じだけ増えるように大きさを決め、スペクトル（試料のみ）と DRT を重ねて比べます。接触喪失とクラックは列や面の単位で、目標に最も近い数を選びます。interphase の r_A は目標に合わせて解きます。組み合わせでの割り当ては加える順序による規約で、counterfactual の Shapley 配分とは別物です。結果は新しいプロセスのタブとして追加できます。詳細は [docs/scenarios.md](docs/scenarios.md) にあります。

### クラック面

粒界とは別の層として、voxel 間の面にクラックを描けます（エディタの「クラック」、キー c / x）。クラックのある面を横切る枝には、面積比インピーダンス `z_A = w/(σ_c + jωε₀ε_c)` の薄層を面の面積 d² あたりで直列に加えます。粒界の面では粒界素子と直列になり、新しいクラックに粒界を自動で付けることはしません。開口 w、ε_c、σ_c はタブごとの固定値です（既定は 1 µm、1、0 = 空のクラック）。w = 0 はクラックなしの極限で、空のクラックが幅全体をふさぐと直流経路がなくなります。

グリッドのほかの要素と同じく、クラックも直列に積んだ L/H 段のそれぞれに繰り返して現れます。1 本の貫通クラックではなく、クラックの分布を表します。クラックは R_bulk の網に残るので、見かけの σ_bulk に入り、R_GB には入りません。面数・向き・投影遮断率・長さは 2D 断面の統計で、3D の面積や体積率ではありません。詳細と解析解による検証は [docs/cracks.md](docs/cracks.md) にあります。

### 規則粒子の端面補正と生成粒径

既定は有限端面で、N粒子に対して内部粒界はN−1枚です。「端面半粒界補正（規則粒子）」は上下のBulk端面へ仮想のδ/2粒界を追加します。規則的なbrick-layerでは粒界密度がN枚相当になり、縦セル数6/12/24/48/96で有限端面の50/75/87.5/93.75/96.875Ωが100Ωへ一致する例をテストしています。Void端面へは追加せず、Bulk|Bulk被覆率にも含めません。

自動k×k粒界がオン、nyがkの倍数、旧GBセルがなく、電極に非接触の列がない場合に有効です（全接触のマスクは併用できます）。条件を外れても設定は保持し、無効な理由を表示します。条件が戻れば再び有効になります。サマリーCSVには、実際に計算に使ったかを出力します。これは規則粒子に対する端面の近似で、周期境界条件ではありません。実際の電極界面との併用も行いません。補正の有無を保存・サマリーCSVに残し、モデル図には½GB、図のファイル名にはend_correctedを付けます。

自動生成のgは現在のkに追従し、生成後のd = D_p/gを表示します。生成を確定するとkをgへ同期し、D_pを保ちます。Undo/Redoは構造とkを一緒に戻しますが、その後にパラメータ欄でkを変えていればkは戻しません。旧ファイルのg/kを推測して書き換えることはしません。

### 出力の意味と近似の規約

- 見かけの `σ_GB = L/[A(R_total − R_bulk)]` は試料全体の抵抗差からの換算値で、粒界層そのものの材料定数ではありません。
- `ε′(f) = −Im(Z)/(ω|Z|²) · L/(ε₀A)` は全セルの見かけの比誘電率です。電極分極を含みます。
- 電流マップは導電電流と変位電流の和の振幅を示し、周波数ごとに最大値を1へ正規化します。周波数間の色を絶対電流として比較できません。
- `f_bulk = σ_bulk/(2πε₀ε_bulk)` が選択した測定帯域外（データがなければ表示帯域 0.1 Hz–10 MHz の外）で、ε_bulk が自由な場合は固定を勧める警告を表示します。プリセットからの目安は Li₆PS₅Cl 約240 MHz、LGPS 約720 MHzです。警告は感度の保証や自動固定ではありません。
- 2D 断面は奥行き方向に一様な strip 構造に相当し、3D での迂回経路を表現しません。圧力はソルバの物理方程式への入力ではなく、圧力タブごとに構造と物性を与えます。
- 面粒界の δ 素子は voxel の厚さ換算の外へ直列に追加する薄層近似です。δ が粒径に比べて十分小さい場合を想定します。
- 階段状に描いた斜めの粒界は面積を過大評価します。理想的な45°の均一薄層では階段面積が√2倍となり、面積だけからの抵抗は1/√2倍になる目安があります。任意のネットワークをこの係数で一律補正できるわけではありません。
- 旧GBセルは配置に依存した幾何学換算を含み、任意形状の定量比較には向きません。読込時の警告から面境界へ変換し、構造・物性・フィットを再確認してください。変換は旧モデルと同じスペクトルを保証しません。
- 現在の端面は有限グリッドで、周期境界ではありません。縦にN粒子なら内部の粒界はN−1枚です。端面の規約と独立した界面空隙は [#42・#43 の設計案](docs/interface-and-volume-conventions.md) に整理しています。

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

![加圧と除圧の導電率・抵抗を比較するサマリー画面 / Summary comparing conductivity and resistance during loading and unloading](docs/images/demo-summary.jpg)

同じデモの加圧（青・塗りつぶし）と除圧（橙・白抜き）の比較です。表と曲線はフィット前の現在のモデル値による計算例で、微視的な材料定数と試料全体の見かけの値を区別しています。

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
- `cracks`（クラックがあるときだけ）は `edges` と同じ並びで `1` = クラック。開口の値はタブの `crack: { width, eps, sigma }`（SI）
- 接触マスクはタブの `electrodes.top` / `electrodes.bottom`（`mask`、`gap`、`eps`）。界面層があれば `interphase: { thickness, sigma, eps }`、`chargeTransfer: { r, c }`、`interphaseUnderGap` も持ちます（SI）
- パラメータは SI 単位で保存
- v1（過程なし）のファイルは読込時に「1st 加圧」1 つへ自動移行します

## CLI（コマンドライン）

ブラウザを開かずに、保存したプロジェクト（`.eisvoxel.json`）を計算できます。スクリプトや AI エージェント向けです。Web アプリと同じ計算エンジンとプロジェクト形式を使うので、同じタブなら同じスペクトル・フィット結果になります。

```bash
vp run @eis/cli#build
node packages/cli/dist/eis-voxel.mjs --help
node packages/cli/dist/eis-voxel.mjs inspect project.eisvoxel.json
node packages/cli/dist/eis-voxel.mjs simulate project.eisvoxel.json --tab 2 -o eis.csv
node packages/cli/dist/eis-voxel.mjs fit project.eisvoxel.json --tab 150MPa --write fitted.eisvoxel.json
node packages/cli/dist/eis-voxel.mjs fit-global project.eisvoxel.json > shared.json
node packages/cli/dist/eis-voxel.mjs sweep project.eisvoxel.json --param sigmaGb --min 1e-8 --max 1e-4 --steps 50
```

- コマンドは `inspect`、`simulate`、`drt`、`fit`、`fit-global`、`rve`、`sweep`、`counterfactual`、`scenarios` です
- 結果は stdout に JSON / CSV で出し、メッセージは stderr に出します
- 単位は SI です
- 入力ファイルは変更しません
- 終了コードは 0（成功）、1（入力・計算エラー）、2（使い方の誤り）です

入出力の詳細とスキーマは [docs/cli.md](docs/cli.md) にあります。

## WebMCP（ブラウザ内の AI エージェント）

[WebMCP](https://github.com/webmachinelearning/webmcp) に対応したブラウザでは、Web アプリが `document.modelContext` にツールを登録します。ブラウザ内の AI エージェントが、開いているプロジェクトを読み取ったり操作したりできます。サーバー不要で、単一の `index.html` でも動きます。

- **読み取り:** `get_project_state`、`get_active_tab`、`get_impedance`、`get_fit_result`、`get_counterfactuals`（劣化機構を除いたときの DC 抵抗）、`compare_scenarios`（DC 抵抗の増加をそろえた劣化シナリオ）、`run_simulation`（パラメータを変えた試算で、プロジェクトは変わりません）
- **変更:** `set_parameters`、`set_crack_properties`、`set_electrode_interface`、`run_fit`、`update_voxels`（クラック面も）、`undo_voxels`、`redo_voxels`
  - 画面と同じ経路で処理します（入力の検証、フィット結果の無効化、モデルエディタの元に戻す）
  - 削除する操作はありません
- **対応していないブラウザ:** 何も登録せず、これまでどおり動きます
- **Chrome で試す:** Chrome は origin trial（149 以降）です。ローカルでは `chrome://flags/#enable-webmcp-testing` を有効にします。公開ページでは、ホストのオリジン用のトークンを `WEBMCP_ORIGIN_TRIAL_TOKEN` に設定してビルドすると、ページに埋め込まれます

詳細は [docs/webmcp.md](docs/webmcp.md) にあります。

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
- `packages/project` — プロジェクトの型・作成・保存形式・検証（Web アプリと CLI で共有）
- `packages/cli` — コマンドライン（`vp pack` で単一ファイル `dist/eis-voxel.mjs` にまとめる）

CI（GitHub Actions）は使いません。チェックはローカルの git hooks（Vite+）で行います。

- `vp install` の時点で、`prepare` の `vp config` がフックを有効にします
- **pre-commit**: `vp staged`（ステージしたファイルに `vp check --fix`）
- **pre-push**: `vp run ready`（`vp check`、全テスト、単一 HTML のビルド）
- PR をマージする前にも `vp run ready` を実行してください
- 単一 HTML はローカルの `apps/website/dist/index.html` にできます
- フックを一時的に止めるときは `VP_GIT_HOOKS=0 git push`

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

**Screenshots.** The [workspace](docs/images/demo-workspace.jpg) shows the microstructure editor alongside Nyquist, Bode, DRT and other spectra. The [summary](docs/images/demo-summary.jpg) compares loading (blue, filled markers) with unloading (orange, open markers). Both use the built-in synthetic LLZO-like demo **before fitting**, not experimental measurements. Summary values are calculated from the current model parameters; microscopic material constants and apparent sample properties are shown separately.

**Apparent conductivities.**

- `σ_total = L/(R_total A)`.
- `σ_bulk = L/(R_bulk A)`, where `R_bulk` is the DC resistance with grain boundaries removed (voids still force detours).
- `σ_GB = L/(R_GB A)` with `R_GB = R_total − R_bulk`.
- These are macroscopic values. The fitted voxel σ_bulk and σ_GB are microscopic material constants.

**Shared fit across pressures.** In the summary, the selected tabs with data can be fitted together: each parameter is shared (one value for all tabs; by default the material constants σ_bulk, ε_bulk, σ_GB, ε_GB), per tab (by default Rs, Q, n) or fixed at each tab's value (e.g. L). Each tab keeps its own structure, frequency range and weighting. The result shows the shared values with errors, area-specific GB values, the conditioning, and each tab's weighted SSR next to its own fit's, to compare models with common material constants. Per-tab electrode parameters can also absorb changes; a good fit does not establish structure as the sole cause. Values can be applied to the tabs and the apply undone. Changed settings or model inputs invalidate the result for applying. When δ differs or is fitted per tab, area-specific values and errors (including δ covariance) are reported per tab.

**Is the grid large enough?** The model explanation compares the whole grid with its four quadrants (Nx/2 × Ny/2) under the same conversion: the deviation (quadrant mean − whole) / whole and the spread between quadrants, judged converged below 5 %, borderline up to 20 %, otherwise not converged. A quadrant without a DC path flags percolation-limited conduction. Automatic grain-boundary positions retain the original grid origin; odd dimensions omit the central row or column. This is a size-sensitivity guideline, not a convergence guarantee for larger grids.

**What a fit can determine.** With face boundaries the spectrum is exactly unchanged when (δ, σ_GB, ε_GB) or (D_p, δ) are scaled together, when grain size is traded for boundary properties via (D_p, σ_GB, ε_GB), and when only L/A is kept. Freeing a whole group is flagged before the fit. After the fit, the singular values of the Jacobian give a condition number and the parameter sets the data cannot resolve. Their errors read "not determined"; the others come from a pseudo-inverse covariance. The δ-independent **area-specific** boundary resistance r_GB^A = δ/σ_GB and capacitance c_GB^A = ε₀ε_GB/δ are reported with errors; σ_GB and ε_GB follow from them once δ is fixed from independent information. δ, D_p, A and L are fixed by default.

**Projects** are autosaved in the browser and can be saved and opened as JSON (format v2 above; v1 files migrate automatically).

**Independent electrode contacts.** Enable interface contact masks to choose contact/gap per column separately at WE and CE, with fixed δ_gap and ε_gap. A gap has area A/nx and is added after the sample elements are converted to physical units, so it is not scaled with L. Enabling initializes δ_gap to L/5000 once; later L edits do not change it. New columns default to contact on resize. Masks persist through save/load and copies (including "copy from the previous tab"), invalidate old fits, and appear as red-outlined gaps in model figures. A zero-depth gap is electrical contact and is shown and counted as contact. The summary CSV adds δ_gap, ε_gap and the per-column contact mask of each electrode. Structures with legacy GB voxels get a warning, since their columns are narrower than A/nx assumes. Sample DRT retains this contact redistribution and removes only lumped Rs/CPE. See [analytic and qualitative validation](docs/contact-validation.md); the 2D trends are distinguished from quantitative reproduction of the paper's 3D model.

**DRT source and interpretation.** Pressure tabs and the summary switch between **Whole cell** (default) and **Sample**, remembered locally. Export filenames carry `cell` or `sample`. A fractional electrode CPE also produces a long-time DRT distribution. The sample model excludes Rs and CPE; measured sample DRT subtracts these terms at the current model values and is labelled **Measured (model corrected)**. This is not an independent electrode separation and does not propagate correction uncertainty. Other spectra remain whole-cell values.

**Limits and conventions.** Apparent σ_GB = L/[A(R_total−R_bulk)] is not the intrinsic boundary conductivity. ε′(f) is the whole-cell apparent permittivity including electrode polarization. Current maps show conduction plus displacement current and normalize each frequency separately. When the intrinsic bulk RC estimate σ_bulk/(2πε₀ε_bulk) lies outside the selected measurement band (or the 0.1 Hz–10 MHz display band without data), a free ε_bulk triggers a recommendation to fix it independently. This is an advisory, not automatic fitting or a sensitivity guarantee.

The 2D model assumes a strip uniform in depth; pressure labels select structures and properties rather than enter a constitutive pressure law. Face δ elements are added outside the voxel thickness conversion as a thin-layer approximation. Staircase boundaries overestimate inclined area (√2 for an ideal 45° layer, suggesting a resistance factor 1/√2 in that ideal case, not a general network correction). Legacy GB cells have arrangement-dependent geometry and should be converted and rechecked for quantitative work. The finite grid has N−1 internal boundaries for N stacked grains, not periodic boundary conditions. See the [interface and representative-volume design](docs/interface-and-volume-conventions.md) for the next changes.

**Electrode interphase and charge transfer.** With contact masks enabled, each electrode's contact patches (A/nx per column) can carry an interphase `z_A = d/(σ + jωε₀ε_r)` and charge transfer `z_A = 1/(1/r_ct + jωc_dl)`, independently and off by default. Gap columns get neither, but the interphase can optionally stay under them, in series with the gap. Both are added once in physical units (not scaled with L). Charge transfer is separate from the lumped electrode CPE, and using both warns about double counting. The DC resistance splits as `R_total = R_bulk + R_GB + R_iface`, with R_bulk and R_GB taken from the network without the layers. Only d/σ and ε/d of the interphase matter, so r_A and c_A are shown. The values are fixed inputs; fitting comes with #76 Phase 2. See [docs/electrode-interface.md](docs/electrode-interface.md).

**Counterfactual resistances.** For the degradation mechanisms present (grain boundaries, cracks, contact loss, interphase, charge transfer), the DC resistance is computed with every subset removed and shown under the macroscopic values: per mechanism the change on removing only it and on keeping only it, the Shapley share averaged over removal orders, its range over the orders, and the interaction. The mechanisms interact (fewer contact patches make an interphase cost more), so no additive split is implied. Internal voids stay as microstructure. See [docs/counterfactuals.md](docs/counterfactuals.md).

**Degradation scenarios.** "Degradation scenarios" in the parameter form adds contact loss, a crack, an interphase and their combinations to the tab's sample. Each is sized so that the DC resistance rises by the same amount over a reference (no cracks, full contact), and the sample spectra and DRTs are overlaid. Contact loss and cracks take the count of columns or faces closest to the target; the interphase r_A is solved to it. In combinations the target is shared out by order of addition, a convention distinct from the counterfactual Shapley shares. The scenarios can be added as tabs of a new process. See [docs/scenarios.md](docs/scenarios.md).

**Crack faces.** Cracks are drawn on voxel faces as a layer separate from grain boundaries (editor keys c / x). Each cracked face adds a thin layer `z_A = w/(σ_c + jωε₀ε_c)` per face area d² in series on the branch that crosses it, in series with the GB element on a boundary face; new cracks never add boundaries. Opening w, ε_c and σ_c are fixed per tab (default 1 µm, 1, 0 = empty). w = 0 is the no-crack limit, and an empty full-width crack removes the DC path. Like every grid element a crack recurs in each of the L/H stacked volumes, so it represents a crack density rather than one crack through the sample. Cracks stay in the R_bulk network (apparent σ_bulk, not R_GB). Face counts, orientation, projected blocking and length are 2D cross-section statistics. See [docs/cracks.md](docs/cracks.md).

**Regular-grain end correction.** Finite ends remain the default. The optional half-GB correction adds δ/2 on each bulk end face, restoring N layers for N regular grains (no GB on void end faces). It applies with auto k×k boundaries, ny divisible by k, no legacy GB voxels and no gap columns on either electrode (an all-contact mask is fine). It is an explicit regular-grain approximation, not periodic boundary conditions or a physical electrode interface. When an edit rules it out, the setting is kept, the reason is shown and it applies again once the conditions return; the summary CSV records whether it was applied. The option persists in projects and summary CSV, while model figures carry ½GB and an end_corrected filename suffix. Grain generation starts from the current k, shows the resulting d = D_p/g and sets k to g while keeping D_p; Undo/Redo restores k with the structure unless k was changed by hand since. Old projects are not inferred or rewritten.

**Command line.** `eis-voxel` (build with `vp run @eis/cli#build`, then `node packages/cli/dist/eis-voxel.mjs`) runs `inspect`, `simulate`, `drt`, `fit`, `fit-global`, `rve`, `sweep`, `counterfactual` and `scenarios` on a saved project, for scripts and AI agents. It shares the engine and project model with the app, so a tab gives the same results; results go to stdout as JSON or CSV in SI units, messages to stderr, and the input is never modified. See [docs/cli.md](docs/cli.md).

**WebMCP.** Where the browser supports [WebMCP](https://github.com/webmachinelearning/webmcp), the app registers tools on `document.modelContext` for in-browser AI agents: read-only `get_project_state`, `get_active_tab`, `get_impedance`, `get_fit_result`, `get_counterfactuals`, `compare_scenarios` and `run_simulation` (what-if, no change), and `set_parameters`, `set_crack_properties`, `set_electrode_interface`, `run_fit`, `update_voxels` (cells, boundaries and cracks), `undo_voxels`, `redo_voxels`, which go through the app's own validation, result invalidation and editor undo; none deletes anything. Without the API nothing is registered. Chrome needs the origin trial (149+) or `chrome://flags/#enable-webmcp-testing`; build with `WEBMCP_ORIGIN_TRIAL_TOKEN=<token>` to embed a token. See [docs/webmcp.md](docs/webmcp.md).

**Development checks.** There is no CI. Vite+ git hooks (enabled by `vp install` through `prepare: vp config`) run `vp staged` before each commit and `vp run ready` (check, all tests, single-file build) before each push. Run `vp run ready` before merging a PR as well. Set `VP_GIT_HOOKS=0` to skip the hooks once.

## 参考文献 / References

- J. K. Eckhardt et al., “Understanding the Impact of Microstructure on Charge Transport in Polycrystalline Materials Through Impedance Modelling”, _J. Electrochem. Soc._ **168**, 090516 (2021). doi:10.1149/1945-7111/ac1cfe
- J. K. Eckhardt et al., “Interplay of Dynamic Constriction and Interface Morphology between Reversible Metal Anode and Solid Electrolyte in Solid State Batteries”, _ACS Appl. Mater. Interfaces_ **14**, 35545–35554 (2022). doi:10.1021/acsami.2c07077
