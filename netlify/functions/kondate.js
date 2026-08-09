// ================================================================
//  受付係（サーバーの中継役）
//  やること：
//   1. アプリから「合言葉」と「写真」を受け取る
//   2. 合言葉が正しいか確認する
//   3. 金庫（環境変数）のAPIキーを使って、写真をClaudeに送る
//   4. Claudeが返した「食材リスト＋献立3つ」をアプリに返す
//  ※ APIキーはこのファイルには書きません。Netlifyの金庫から読みます。
// ================================================================

exports.handler = async (event) => {
  // --- スマホ等からの事前確認(CORS)に返事する ---
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers: cors, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers: cors, body: JSON.stringify({ error: "POSTだけ受け付けます" }) };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const { passcode, image, mediaType, allergies } = body;

    // --- 守り1：合言葉のチェック ---
    // 合言葉は金庫(環境変数 APP_PASSCODE)に入れます。未設定なら "harada" を仮に使う。
    const PASS = process.env.APP_PASSCODE || "harada";
    if (!passcode || passcode !== PASS) {
      return { statusCode: 401, headers: cors, body: JSON.stringify({ error: "合言葉がちがいます" }) };
    }

    // --- 写真が来ているか ---
    if (!image) {
      return { statusCode: 400, headers: cors, body: JSON.stringify({ error: "写真がありません" }) };
    }

    // --- 金庫からAPIキーを取り出す ---
    const KEY = process.env.ANTHROPIC_API_KEY;
    if (!KEY) {
      return { statusCode: 500, headers: cors, body: JSON.stringify({ error: "サーバーにAPIキーが設定されていません" }) };
    }

    // --- Claudeへの指示文 ---
    const avoid = (Array.isArray(allergies) && allergies.length)
      ? `\nなお、次の食材は【アレルギー】のため、材料にも献立にも絶対に使わないでください：${allergies.join("、")}。`
      : "";

    const instruction =
`あなたは家庭料理のプロです。添付の写真は、冷蔵庫の中か、買ってきた食材です。
写真に写っている食材を読み取り、その食材で作れる献立を3つ考えてください。${avoid}

必ず次のJSON形式だけで答えてください。前置きや説明、\`\`\`such as code fences\`\`\` は一切つけないでください。

{
  "foods": ["読み取れた食材名", "..."],
  "recipes": [
    {
      "name": "料理名",
      "emoji": "料理に合う絵文字1つ",
      "time": 調理時間の数字(分),
      "wash": 洗い物のおよその数(数字),
      "cost": おおよその材料費(円・数字),
      "kcal": 1人分のカロリー(数字),
      "protein": 1人分のたんぱく質(g・数字),
      "stock": 作り置きできるなら true / できないなら false,
      "kidFriendly": 子どもが食べやすいなら true / そうでなければ false,
      "allergens": ["卵","乳","小麦","そば","落花生","えび","かに" のうち含むもの],
      "uses": ["この料理で使う、写真にあった食材"],
      "need": [{"n":"買い足しが要る材料名","a":"分量"}],
      "ing": [["材料名","分量(gなど)"], ["...","..."]],
      "steps": ["手順1","手順2","..."],
      "kid": "子ども向けの簡単なアレンジを一言"
    }
  ]
}

材料の分量は、できるだけグラム(g)で書いてください。献立はちょうど3つにしてください。`;

    // --- Claude API を呼ぶ ---
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 2000,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: mediaType || "image/jpeg", data: image } },
              { type: "text", text: instruction },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return { statusCode: 502, headers: cors, body: JSON.stringify({ error: "AIの呼び出しに失敗しました", detail: errText }) };
    }

    const data = await res.json();

    // --- 返事から本文を取り出す ---
    let text = (data.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    // 念のため ```json ``` が付いていたら外す
    text = text.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return { statusCode: 500, headers: cors, body: JSON.stringify({ error: "AIの返事を読み取れませんでした", raw: text }) };
    }

    return { statusCode: 200, headers: cors, body: JSON.stringify(parsed) };

  } catch (err) {
    return { statusCode: 500, headers: cors, body: JSON.stringify({ error: "サーバーでエラーが出ました", detail: String(err) }) };
  }
};
