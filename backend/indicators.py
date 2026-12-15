"""日线技术指标。输入为按交易日升序排列的不复权 OHLCV，成交量单位为股。"""
from math import fsum, sqrt


def features(bars):
    """先用完整历史预热，最后由调用方截取展示窗口。所有计算仅使用当日及以前的数据。"""
    close = [row["close"] for row in bars]
    volume = [row["volume"] for row in bars]
    output = []
    fast = slow = signal = 0.0
    for i, row in enumerate(bars):
        price = close[i]
        previous = close[i - 1] if i else None
        result = dict(row, prevClose=previous)
        result["change"] = round(price - previous, 4) if previous else None
        result["pct"] = round(100 * (price / previous - 1), 4) if previous else None
        result["amplitude"] = round(100 * (row["high"] - row["low"]) / previous, 4) if previous else None
        for n in (5, 10, 20, 60):
            result[f"ma{n}"] = round(fsum(close[i+1-n:i+1]) / n, 4) if i+1 >= n else None
        for n in (5, 10):
            result[f"volMa{n}"] = round(fsum(volume[i+1-n:i+1]) / n, 2) if i+1 >= n else None
        # 放量比较采用前 5 个交易日，分母不包含正在判断的当天。
        base = fsum(volume[i-5:i]) / 5 if i >= 5 else 0
        result["volumeRatio"] = round(volume[i] / base, 4) if base else None
        result["volumeSpike"] = bool(base and volume[i] >= 2 * base)

        if i >= 19:
            sample = close[i-19:i+1]
            mid = fsum(sample) / 20
            sigma = sqrt(fsum((p-mid)**2 for p in sample) / 20)
            result["bollUpper"] = round(mid + 2 * sigma, 4)
            result["bollLower"] = round(mid - 2 * sigma, 4)
        else:
            result["bollUpper"] = result["bollLower"] = None

        # EMA 以第一笔收盘价为种子，递推中途不舍入。柱值采用国内常见的两倍差值。
        if i == 0:
            fast = slow = price
        else:
            fast += (price - fast) * (2 / 13)
            slow += (price - slow) * (2 / 27)
        dif = fast - slow
        signal += (dif - signal) * (2 / 10)
        result.update(dif=round(dif, 5), dea=round(signal, 5), macd=round(2 * (dif - signal), 5))
        output.append(result)
    return output
