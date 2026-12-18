// The Railgun engine's browser storage and prover ship without types.
declare module 'level-js' {
  const LevelJs: new (name: string) => never;
  export default LevelJs;
}
declare module 'snarkjs' {
  export const groth16: unknown;
}
