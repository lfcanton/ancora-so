import rawTokens from '../../styles/tokens.css?raw';
import { parseTokens } from '../../lib/tokens';

export const tokens = parseTokens(rawTokens);
