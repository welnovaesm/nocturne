// css-tree 3.2.1 ships no TypeScript declarations for this subpath.
declare module 'css-tree/tokenizer' {
  export function tokenize(source: string, visit: (type: number, start: number, end: number) => void): void;
  export const tokenTypes: Readonly<Record<
    | 'Ident' | 'Function' | 'WhiteSpace' | 'Comment' | 'Comma' | 'BadString' | 'BadUrl'
    | 'LeftParenthesis' | 'RightParenthesis' | 'LeftSquareBracket' | 'RightSquareBracket'
    | 'LeftCurlyBracket' | 'RightCurlyBracket', number
  >>;
}
