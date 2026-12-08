import csv
import hashlib
import io
import math
import re
import unicodedata
from decimal import Decimal, InvalidOperation
from pydantic import BaseModel, ConfigDict, Field, ValidationError

MAX_ROWS = 1000
MAX_BYTES = 1_000_000
FIELDS = ("sku", "name", "category", "description", "price_inr")
FEATURE_VERSION = "hash-token-384-v1"


class FeedInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seller_id: str = Field(min_length=1, max_length=100, pattern=r"^[a-zA-Z0-9_-]+$")
    csv_text: str = Field(min_length=1, max_length=MAX_BYTES)


class Product(BaseModel):
    sku: str = Field(min_length=1, max_length=64, pattern=r"^[A-Z0-9_-]+$")
    name: str = Field(min_length=1, max_length=200)
    category: str = Field(min_length=1, max_length=100)
    description: str = Field(max_length=4000)
    price_minor: int = Field(ge=1, le=2_147_483_647)
    currency: str = "INR"


def clean(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).split())


def read_rows(text: str) -> list[dict]:
    if len(text.encode("utf-8")) > MAX_BYTES:
        raise ValueError("Feed exceeds byte limit")
    try:
        reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")), strict=True)
        if reader.fieldnames is None or len(reader.fieldnames) != len(FIELDS) or set(reader.fieldnames) != set(FIELDS):
            raise ValueError("CSV must contain sku,name,category,description,price_inr")
        rows = []
        for row in reader:
            if len(rows) >= MAX_ROWS:
                raise ValueError("Feed exceeds row limit")
            rows.append(row)
    except csv.Error as exc:
        raise ValueError("Malformed CSV") from exc
    if not rows:
        raise ValueError("Feed has no product rows")
    return rows


def normalize(row: dict) -> Product:
    if None in row or any(row.get(key) is None for key in FIELDS):
        raise ValueError("Wrong column count")
    values = {k: clean(row[k]) for k in FIELDS}
    amount = values.pop("price_inr")
    if not re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,2})?", amount):
        raise ValueError("Price must be positive INR with at most two decimals")
    try:
        minor = int(Decimal(amount) * 100)
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("Invalid price") from exc
    try:
        return Product(**{**values, "sku": values["sku"].upper()}, price_minor=minor)
    except ValidationError as exc:
        raise ValueError("Invalid product fields: " + ", ".join(str(e["loc"][0]) for e in exc.errors())) from exc


def vector(text: str) -> list[float]:
    values = [0.0] * 384
    for token in re.findall(r"\w+", text.casefold()):
        digest = hashlib.sha256(token.encode()).digest()
        values[int.from_bytes(digest[:4], "big") % 384] += 1 if digest[4] % 2 else -1
    norm = math.sqrt(sum(v * v for v in values))
    return [round(v / norm, 8) for v in values] if norm else values


def prepare(product: Product, seller_id: str) -> list[dict]:
    source = f"seller:{seller_id}:sku:{product.sku}"
    content = f"{product.name}\nCategory: {product.category}\n{product.description}".strip()
    revision = hashlib.sha256(content.encode()).hexdigest()
    return [{"source_ref": source, "seller_id": seller_id, "scope": "SELLER", "allowed_roles": ["SELLER", "ADMIN"],
             "revision": revision, "chunk_index": i, "text": content[start:start+500],
             "feature_version": FEATURE_VERSION, "features": vector(content[start:start+500])}
            for i, start in enumerate(range(0, len(content), 450))]


def process_row(row: dict, index: int, seller_id: str, seen: set[str]) -> dict:
    try:
        product = normalize(row)
        if product.sku in seen:
            return {"row": index, "status": "duplicate", "sku": product.sku}
        chunks = prepare(product, seller_id)
        seen.add(product.sku)
        return {"row": index, "status": "accepted", "product": product.model_dump(), "chunks": chunks}
    except ValueError as exc:
        return {"row": index, "status": "rejected", "error": str(exc)}


def process(data: FeedInput) -> dict:
    seen: set[str] = set()
    results = [process_row(row, i, data.seller_id, seen) for i, row in enumerate(read_rows(data.csv_text), 1)]
    return summarize(results)


def summarize(results: list[dict]) -> dict:
    return {"accepted": sum(r["status"] == "accepted" for r in results),
            "duplicates": sum(r["status"] == "duplicate" for r in results),
            "rejected": sum(r["status"] == "rejected" for r in results), "results": results}
