export const STARTER_SOURCE = `# Welcome to phdl — hardware, written like Python.
# Edit anything: the design recompiles as you type.

chip FullAdder(a, b, cin) -> (sum, cout):
    t = a ^ b
    sum = t ^ cin
    cout = (a & b) | (cin & t)

chip Adder4(a[4], b[4], cin) -> (sum[4], cout):
    carry = cin
    for i in range(4):
        sum[i], carry = FullAdder(a[i], b[i], carry)
    cout = carry

# The last chip is the top: toggle its inputs on the right.
chip Top(a[4], b[4], cin) -> (sum[4], cout, ticks[8]):
    sum, cout = Adder4(a, b, cin)
    ticks = reg(ticks + 1)
    odd = reduce_xor(sum)
`;
