module.exports = (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.status(200).json({
    status: "ok",
    service: "QuantPulse Financial Time-Series API",
    runtime: "Vercel Serverless (Node.js)",
    version: "1.0.0",
    timestamp: new Date().toISOString()
  });
};
