from statistics import median
from timeit import repeat
from pathlib import Path
from check import audit,load
data=Path(__file__).with_name("example.json").read_bytes()
assert audit(load(data))
print(len(data),"bytes", median(repeat(lambda:audit(load(data)),number=10000,repeat=5))*1000/10000,"ms/record")
