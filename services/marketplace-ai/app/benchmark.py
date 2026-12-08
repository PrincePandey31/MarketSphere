from time import perf_counter
from .feed import FeedInput, process


def main():
    text = "sku,name,category,description,price_inr\n" + "\n".join(f"SKU-{i},Sample {i},Electronics,Synthetic description,199.99" for i in range(1000))
    start = perf_counter()
    result = process(FeedInput(seller_id="benchmark", csv_text=text))
    elapsed = perf_counter() - start
    assert result["accepted"] == 1000 and result["rejected"] == 0
    print(f"Processed 1000 synthetic rows in {elapsed:.3f}s ({1000 / elapsed:.1f} rows/s)")


if __name__ == "__main__":
    main()
