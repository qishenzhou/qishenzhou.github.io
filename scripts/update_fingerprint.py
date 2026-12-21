"""Build the bilingual research fingerprint. Only the resulting JSON goes to Pages."""
import hashlib
import io
import json
import math
import os
import re
import tarfile
from collections import defaultdict
from datetime import date
from pathlib import Path

import bibtexparser
import numpy as np
import onnxruntime as ort
import requests
from requests.adapters import HTTPAdapter
from tokenizers import Tokenizer
from urllib3.util.retry import Retry

DATA = Path(__file__).resolve().parents[1] / "data"
MODEL = "https://chroma-onnx-models.s3.amazonaws.com/all-MiniLM-L6-v2/onnx.tar.gz"
# Published by chroma-core/chroma in onnx_mini_lm_l6_v2.py
DIGEST = "913d7300ceae3b2dbc2c50d1de4baacab4be7b9380491c27fab7418616a16ec3"
HTTP = requests.Session()
HTTP.mount("https://", HTTPAdapter(max_retries=Retry(
    total=3, backoff_factor=2, respect_retry_after_header=False,
    status_forcelist=[500, 502, 503, 504])))


def embeddings(texts):
    """Mean-pooled, unit-length all-MiniLM-L6-v2 vectors, CPU only."""
    path = Path.home() / ".cache" / "research-fingerprint" / "model.tar.gz"
    if not path.exists():
        response = HTTP.get(MODEL, timeout=90)
        response.raise_for_status()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(response.content)
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != DIGEST:
        path.unlink()
        raise ValueError("Unverified MiniLM archive")
    with tarfile.open(fileobj=io.BytesIO(raw)) as archive:
        tokenizer = Tokenizer.from_buffer(archive.extractfile("onnx/tokenizer.json").read())
        session = ort.InferenceSession(archive.extractfile("onnx/model.onnx").read(),
                                       providers=["CPUExecutionProvider"])
    tokenizer.enable_padding()
    tokenizer.enable_truncation(max_length=128)
    result = {}
    texts = sorted(set(texts))
    for start in range(0, len(texts), 32):
        batch = texts[start:start + 32]
        tokens = tokenizer.encode_batch(batch)
        ids = np.array([t.ids for t in tokens], dtype=np.int64)
        mask = np.array([t.attention_mask for t in tokens], dtype=np.int64)
        hidden = session.run(None, {"input_ids": ids, "attention_mask": mask,
                                    "token_type_ids": np.zeros_like(ids)})[0]
        pooled = (hidden * mask[:, :, None]).sum(axis=1)
        result.update(zip(batch, pooled / np.linalg.norm(pooled, axis=1, keepdims=True)))
    return result


def doi(value):
    return re.sub(r"^https?://(dx\.)?doi\.org/", "", value.strip().lower())


def papers():
    parser = bibtexparser.bparser.BibTexParser(interpolate_strings=False, ignore_nonstandard_types=False)
    bib = parser.parse((DATA / "papers_eng.bib").read_text(encoding="utf8"))
    result = {}
    for entry in bib.entries:
        if entry.get("doi"):
            entry["title"] = re.sub(r"[{}]", "", entry["title"])
            result[doi(entry["doi"])] = entry
    if not result:
        raise ValueError("No DOI records in BibTeX")
    return result


def query(entity, field, values, fields):
    values = sorted(values)
    records = []
    for start in range(0, len(values), 40):
        params = {"filter": field + ":" + "|".join(values[start:start+40]),
                  "select": fields, "per_page": 100}
        if os.getenv("OPENALEX_API_KEY"):
            params["api_key"] = os.environ["OPENALEX_API_KEY"]
        try:
            response = HTTP.get("https://api.openalex.org/" + entity, params=params, timeout=40)
            response.raise_for_status()
        except requests.RequestException as exc:
            status = exc.response.status_code if exc.response is not None else "network error"
            raise RuntimeError(f"OpenAlex {entity} request failed ({status})") from None
        data = response.json()
        records.extend(data["results"])
    return records


def slug(k):
    return k["id"].split("/")[-1]


def weight(paper, citations, year):
    def owner(name):
        return re.sub(r"[{},]", "", name).strip().lower() in ("zhou qishen", "qishen zhou")
    authors = re.split(r"\s+and\s+", paper["author"], flags=re.I)
    corresponding = re.split(r"\s+and\s+", paper.get("corres", ""), flags=re.I)
    author = 1.2 if owner(authors[0]) or any(map(owner, corresponding)) else 1.
    age = max(0, year - int(paper["year"]))
    return author * 2 ** (-age / 8) * (1 + .06 * math.log1p(min(citations, 100)))


def clusters(keywords, vectors):
    """Use the most widespread term as the anchor. Avoid transitive synonym chains."""
    anchors = {}
    for key in sorted(keywords, key=lambda k: (-keywords[k]["works_count"], k)):
        def similarity(anchor):
            return round(float(vectors[key] @ vectors[anchor]), 4)
        nearest = max(anchors, key=similarity, default=None)
        if nearest:
            score = similarity(nearest)
            a, b = keywords[key], keywords[nearest]
            same_topic = (a["topics"] and b["topics"] and
                          a["topics"][0]["id"] == b["topics"][0]["id"])
            # A narrower form like short-term traffic forecasting may use
            # the anchor's alternative name instead of its preferred term.
            aliases = [b["display_name"], *b["display_name_alternatives"]]
            variant = any(t.lower() in a["display_name"].lower() for t in aliases if len(t) >= 8)
            if score >= .86 or (same_topic and variant and score >= .80):
                anchors[nearest].append(key)
                continue
        anchors[key] = [key]
    return anchors


def phrase(text):
    return " " + re.sub(r"[^a-z0-9]+", " ", text.lower()).strip() + " "


def rank(bib, works, keywords, total, year):
    vectors = embeddings([p["title"] for p in bib.values()] +
                         [k["display_name"] for k in keywords.values()])
    groups = clusters(keywords, {key: vectors[k["display_name"]] for key, k in keywords.items()})
    parent = {key: anchor for anchor, terms in groups.items() for key in terms}
    titles = [set(phrase(p["title"]).split()) for p in bib.values()]
    support = defaultdict(set)
    for d, work in works.items():
        for tag in work["keywords"]:
            if tag["score"] >= .9:
                support[parent[slug(tag)]].add(d)
    contributions = defaultdict(dict)
    for d, work in sorted(works.items()):
        paper = bib[d]
        title = paper["title"]
        confidence, relevance = defaultdict(float), defaultdict(float)
        for tag in work["keywords"]:
            key = slug(tag)
            group = parent[key]
            term = keywords[key]
            score = tag["score"]
            if not 0 < score <= 1:
                raise ValueError("Invalid OpenAlex keyword confidence")
            names = [term["display_name"], *term["display_name_alternatives"]]
            literal = any(phrase(t) in phrase(title) for t in names if len(t) >= 3)
            overlap = set(phrase(term["display_name"]).split()) & set(phrase(title).split())
            specific = any(len(t) > 5 and sum(t in words for words in titles) <= len(titles) / 3
                           for t in overlap)
            bonus = .18 if literal else .10 if specific else 0.
            if len(support[group]) >= 2 and score >= .9:
                bonus += .25
            similarity = round(float(vectors[title] @ vectors[term["display_name"]]), 4)
            # Select central concepts first. Within one paper, aliases count just once.
            relevance[group] = max(relevance[group], .6 * similarity + .4 * score + bonus)
            confidence[group] = max(confidence[group], score)
        ordered = sorted(relevance, key=lambda g: (-relevance[g], g))
        for i, group in enumerate(ordered[:3]):
            if i and relevance[group] < .59:
                break
            contributions[group][d] = confidence[group] * weight(paper, work["cited_by_count"], year)

    results = []
    for anchor, scores in contributions.items():
        # Use the most common member's global frequency as an IDF proxy.
        # Softening the IDF limits the advantage of rare, incidental terms.
        df = keywords[anchor]["works_count"]
        idf = math.sqrt(math.log((1 + total) / (1 + df)))
        results.append((idf * sum(scores.values()), anchor, sorted(scores), groups[anchor]))
    return sorted(results, key=lambda r: (-r[0], r[1]))


# Display names only. New OpenAlex IDs are ranked even without a translation.
LABELS = {
    "traffic-forecasting": ("Traffic Prediction", "交通预测", "Transportation"),
    "signalized-intersections": ("Signalized Intersections", "信号交叉口", "Transportation"),
    "eco-driving": ("Eco-Driving", "生态驾驶", "Transportation"),
    "connected-and-automated-vehicles": ("Connected & Automated Vehicles", "智能网联汽车", "Transportation"),
    "connected-and-autonomous-vehicles": ("Connected & Autonomous Vehicles", "网联自动驾驶汽车", "Transportation"),
    "mixed-traffic-flow": ("Mixed Traffic", "混合交通流", "Transportation"),
    "large-language-models": ("Large Language Models", "大语言模型", "Computer Science"),
    "sparse-sensor-data": ("Sparse Sensor Data", "稀疏传感器数据", "Engineering"),
    "highway-traffic": ("Highway Traffic", "高速公路交通", "Transportation"),
    "graph-autoencoder": ("Graph Autoencoders", "图自编码器", "Computer Science"),
    "2024-noto-peninsula-earthquake": ("2024 Noto Earthquake", "2024 年能登半岛地震", "Earth Sciences"),
    "bias-audits": ("Bias Auditing", "偏见审计", "Computer Science"),
    "low-speed-traffic": ("Low-Speed Traffic", "低速交通流", "Transportation"),
    "logistics-optimization": ("Logistics Optimization", "物流优化", "Operations Research"),
    "optimization-modeling": ("Optimization Modeling", "优化建模", "Operations Research"),
    "multi-source-data-fusion": ("Multi-Source Data Fusion", "多源数据融合", "Computer Science"),
    "multi-agent-deep-reinforcement-learning": ("Multi-Agent Deep Reinforcement Learning", "多智能体深度强化学习", "Computer Science"),
    "car-following": ("Car Following", "跟驰行为", "Transportation"),
    "memory-kernel": ("Memory Kernels", "记忆核", "Mathematics"),
    "career-recommendation": ("Career Recommendation", "职业推荐", "Computer Science"),
    "autonomous-vehicles": ("Autonomous Vehicles", "自动驾驶汽车", "Transportation"),
    "post-earthquake-recovery": ("Post-Earthquake Recovery", "震后恢复", "Engineering"),
    "extended-kalman-filter": ("Extended Kalman Filter", "扩展卡尔曼滤波", "Engineering"),
    "transfer-learning": ("Transfer Learning", "迁移学习", "Computer Science"),
    "real-time-traffic-estimation": ("Real-Time Traffic Estimation", "实时交通状态估计", "Transportation"),
    "emission-estimation": ("Emission Estimation", "排放估计", "Environmental Science"),
    "domain-adaptation": ("Domain Adaptation", "域适应", "Computer Science"),
}
FIELDS = {"Transportation": "交通运输工程", "Engineering": "工程学", "Computer Science": "计算机科学",
          "Earth Sciences": "地球科学", "Operations Research": "运筹学", "Mathematics": "数学",
          "Environmental Science": "环境科学", "Multidisciplinary": "跨学科", "Social Sciences": "社会科学"}


def build(bib, works, keywords, year):
    # Fixed OpenAlex reference size (~300 million works, Dec 2026) avoids
    # changing the snapshot on account of daily growth in unrelated fields.
    ranked = rank(bib, works, keywords, 300_000_000, year)
    if not ranked or not ranked[0][0] > 0:
        raise ValueError("No usable topics")
    topics = []
    for score, key, dois, members in ranked:
        term = keywords[key]
        if key in LABELS:
            en, zh, field = LABELS[key]
        else:
            en = zh = term["display_name"]
            field = term["topics"][0]["field"]["display_name"] if term["topics"] else "Multidisciplinary"
            print("New OpenAlex term, using original label:", key)
        area = {"en": "Transportation Engineering" if field == "Transportation" else field,
                "zh": FIELDS.get(field, field)}
        topics.append(dict(id=key, en=en, zh=zh, area=area, share=round(100*score/ranked[0][0], 1),
                           keywords=sorted(members), dois=dois))
    return {"topics": topics}


def refresh(bib, previous):
    rows = query("works", "doi", bib, "doi,keywords,cited_by_count")
    works = {doi(w["doi"]): w for w in rows if w.get("doi") and w.get("keywords") and doi(w["doi"]) in bib}
    known = {d for topic in previous.get("topics", []) for d in topic["dois"]}
    if not works or (known & bib.keys()) - works.keys():
        raise ValueError("Incomplete OpenAlex response. Keeping previous fingerprint.")
    for d in sorted(bib.keys() - works.keys()):
        print("Waiting for OpenAlex keywords:", d)
    ids = {slug(k) for work in works.values() for k in work["keywords"]}
    metadata = query("keywords", "id", ids, "id,display_name,display_name_alternatives,works_count,topics")
    keywords = {slug(row): row for row in metadata if slug(row) in ids}
    if keywords.keys() != ids:
        raise ValueError("Missing keyword metadata. Keeping previous fingerprint.")
    data = build(bib, works, keywords, date.today().year)
    print(f"{len(works)}/{len(bib)} DOIs, {len(ids)} OpenAlex keywords, {len(data['topics'])} topics")
    return data


if __name__ == "__main__":
    path = DATA / "fingerprint.json"
    previous = json.loads(path.read_text(encoding="utf8")) if path.exists() else {}
    result = refresh(papers(), previous)
    if result != previous:
        path.write_text(json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf8")
