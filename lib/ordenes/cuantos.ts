/** "1 orden" / "2 órdenes": sin "orden(es)" en pantalla. */
export const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
