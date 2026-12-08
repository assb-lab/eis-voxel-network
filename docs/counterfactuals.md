# 劣化機構を除いたときの DC 抵抗（counterfactual 分離）— #76 Phase 2-1

試料の DC 抵抗を、劣化機構を取り除いた状態でも計算し直し、各機構がどれだけ抵抗を増やしているかを示します。機構どうしは相互作用するので、抵抗の増加を機構ごとの独立な和に分けられるとは限りません。そこで、ひとつの値に決めつけず、除く順序による違いと相互作用の大きさも一緒に出します。

## 機構と「除く」の定義

| 機構                      | 存在の条件                   | 除いた状態                                                      |
| ------------------------- | ---------------------------- | --------------------------------------------------------------- |
| 粒界 `gb`                 | 網に粒界の素子がある         | 理想粒界（横切る抵抗 0、粒界に沿う電流なし）。R_bulk と同じ規約 |
| クラック `crack`          | クラック面があり、開口 w > 0 | クラック面を閉じる                                              |
| 接触喪失 `contact`        | 接触マスクに非接触の列がある | 全列を接触にする（gap の値は使われなくなる）                    |
| Interphase                | どちらかの電極に interphase  | 取り除く（「空隙の列にも残す」の設定も外す）                    |
| 電荷移動 `chargeTransfer` | どちらかの電極に電荷移動     | 取り除く                                                        |

内部の Void は試料の微細構造として残します（劣化機構として除くことはしません）。電荷移動は正常な界面にもある素子ですが、除いたときの変化を見るために同じ枠組みで扱います。Rs と CPE は含めません。

## 計算するもの

存在する機構が n 個なら、その部分集合 2ⁿ 通りそれぞれを残した状態の DC 抵抗 R(S) を計算します（S は残す機構の集合。n ≤ 5 なので最大 32 回）。DC 抵抗は、抵抗を持つ素子の容量を開放した解です。

| 量                        | 定義                                                              |
| ------------------------- | ----------------------------------------------------------------- |
| これだけ除く（removeOne） | R(全機構) − R(全機構 − {i})。ほかの機構がすべて残った状態での寄与 |
| これだけ残す（alone）     | R({i}) − R(∅)。ほかの機構がない状態での寄与                       |
| Shapley 配分              | 除く順序 n! 通りについて、i を除いたときの抵抗変化を平均した値    |
| 順序による範囲            | 除く順序によって i の抵抗変化がとりうる最小値と最大値             |
| 相互作用                  | (R(全機構) − R(∅)) − Σᵢ alone_i                                   |

Shapley 配分の合計は常に R(全機構) − R(∅) に一致します。i の前に残っている機構の集合は、順序によってほかの機構の任意の部分集合になります。そのため Shapley 配分は、その部分集合 S についての重み |S|!(n−|S|−1)!/n! つきの平均で、範囲はその最小と最大です。機構が 2 個なら、Shapley 配分は removeOne と alone の平均です。相互作用が正なら機構どうしが抵抗を強め合い、負なら重なり合っています。

既存の巨視的な分け方との関係は次のとおりです。

- 粒界だけがあるとき、粒界の removeOne は R_GB に、R(∅) は R_bulk に一致します。
- R_iface は、interphase と電荷移動を同時に除いたときの変化 R(全機構) − R(全機構 − {interphase, 電荷移動}) です。

## 例: 接触喪失と interphase

上の電極の 1/3 が非接触で、接触部に interphase がある試料では、interphase は全面接触なら r/A のところ、残った接触部だけでは少なくとも r/(2A/3) かかります（Thomson の下限）。そのため interphase の removeOne は alone より大きく、相互作用は正になります。こうした場合は、どちらを先に除くかで配分が変わります。Shapley 配分は一つの規約による値で、範囲の幅が「機構ごとの寄与」という問いがどこまで意味を持つかの目安になります。

96×96 の格子で 5 機構すべてがある例（σ_bulk = 0.05 S/m、σ_GB = 10⁻⁴ S/m、δ = 10 nm、3 voxel の規則粒子と 5 % の Void、中央の行に幅 1/3 の空のクラック、上の電極の 1/3 が非接触で接触部に r_A = 2×10⁻³ Ω m² の interphase、下の電極に r_ct = 3×10⁻⁴ Ω m²、A = 1 cm²、L = 0.5 mm）では、R_total = 286 Ω、R(∅) = 118 Ω、相互作用 = 29 Ω でした。接触喪失は「これだけ残す」10.4 Ω に対し「これだけ除く」30.6 Ω で、順序による範囲は 9.6–32.6 Ω でした。

## 画面と操作

- タブの「巨視的な量」の下に、存在する機構ごとの表を出します（機構がなければ出しません）。モデルを変えると自動で計算し直し、計算中は前の結果を薄く表示します。フィットの実行中は止めます。
- 部分集合ごとの計算は Worker プールに 1 件ずつ分けて並列に流し、新しい入力が来たら待ち行列から外します。
- CLI: `eis-voxel counterfactual <project> [--tab …] [-f json|csv]`。JSON は機構ごとの値と、部分集合ごとの抵抗 `subsets` を返します。CSV は機構ごとに 1 行です。
- WebMCP: 読み取り専用の `get_counterfactuals`（`params` で一時的にパラメータを変えた試算もできます）。

## 検証

`packages/core/tests/mechanisms.test.ts` で次を確認しています。

- 機構がないときは R_total = R(∅)
- 一様な全面接触では interphase と電荷移動が加算的で（相互作用 0）、どの量も r/A に一致すること
- 接触喪失と interphase は強め合い、interphase の removeOne が Thomson の下限 r/(A/2) 以上になること。2 機構では Shapley 配分が removeOne と alone の平均になること
- 5 機構で、Shapley 配分が全順序の列挙と一致し、合計が R_total − R(∅) になること。どの順序でも変化が正であること。R_iface との関係
- 粒界だけのとき、removeOne が R_GB に、R(∅) が R_bulk に一致すること
- 全幅のクラックでは R_total = ∞ で、クラックを除くと有限になること。w = 0 のクラックは機構に数えないこと
- 除いた状態を作っても入力を変えず、ほかの機構を残すこと

CLI と WebMCP の結果がアプリの Worker と同じ値になることも、それぞれのテストで確認しています。

## English summary

The DC resistance is recomputed with each subset of the present degradation mechanisms removed: grain boundaries (made ideal, as for R_bulk), crack faces (closed), contact loss (every column in contact), the electrode interphase and charge transfer (dropped). Internal voids stay as microstructure; Rs and the CPE are excluded. For n mechanisms (n ≤ 5) this is 2ⁿ DC solves with the capacitors of resistive elements open. Per mechanism the app reports the change on removing only it, on keeping only it, the Shapley share (the change averaged over all n! removal orders; the shares add up to R_total − R(none)) and its range over the orders, plus the interaction (R_total − R(none)) − Σ keep-only. The mechanisms interact, so no additive split is implied; e.g. an interphase on fewer contact patches costs more, so contact loss and an interphase reinforce each other. With grain boundaries only, the share equals R_GB; R_iface is the joint removal of the interphase and charge transfer. The table appears under the macroscopic values and is recomputed on the worker pool (one task per subset, cancelled on new input, paused while fitting). CLI: `eis-voxel counterfactual`; WebMCP: `get_counterfactuals`. Analytic checks are in `packages/core/tests/mechanisms.test.ts`.
