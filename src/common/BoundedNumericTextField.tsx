import {
  IconButton,
  InputAdornment,
  TextFieldProps,
  useTheme,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import {
  removeTrailingZeros,
  setNumberWithinBounds,
} from '../utils/numberFunctions.ts';
import { CustomInput } from '../styles/App-styles.ts';
import { useRef } from 'react';

type eventType = React.ChangeEvent<HTMLInputElement>;
type BoundedNumericTextFieldProps = {
  /**
   * The text shown. The field keeps no copy of it: every change, also the
   * tidying when it loses focus, goes to `afterChange`.
   */
  value: string;
  minValue: number;
  maxValue: number;
  addIconButtons?: boolean;
  allowDecimals?: boolean;
  allowNegatives?: boolean;
  afterChange: (s: string) => void;
  maxSigDigits?: number;
} & TextFieldProps;

export const BoundedNumericTextField = ({
  value: textFieldValue,
  minValue,
  maxValue,
  addIconButtons = true,
  allowDecimals = true,
  allowNegatives = false,
  afterChange,
  maxSigDigits = 6,
  ...props
}: BoundedNumericTextFieldProps) => {
  const ref = useRef<HTMLInputElement | null>(null);

  const stringIsEmpty = (value: string) => {
    return value === '';
  };
  const theme = useTheme();
  const isAllZerosNum = /^0*\.?0*$/;
  const isFloatNum = /^-?[0-9]*\.?[0-9]*$/;
  const isIntegerNum = /^-?[0-9]+$/;
  const hasOnlyOneComma = /^[^.,]*,[^.,]*$/;
  // "1,000", also pasted behind the 0 the field started with
  const thousandsGroup = /-?0*[1-9][0-9]{0,2},[0-9]{3}$/;
  const skipMinMaxCheck = (value: string) => {
    const lastIndexIsDecimal = value.charAt(value.length - 1) === '.';
    const isEmpty = stringIsEmpty(value);
    const isAllZeros = isAllZerosNum.test(value);
    const isInteger = isIntegerNum.test(value);
    // skipping minMax on all 0s allows values less than 1 to be entered

    return lastIndexIsDecimal || isEmpty || (isAllZeros && !isInteger);
  };

  const setMinMaxValue = (value: string): string => {
    if (skipMinMaxCheck(value)) return value;
    const valueNum = Number(value);

    const boundedNum = setNumberWithinBounds(valueNum, minValue, maxValue);

    const numberInBounds = boundedNum === valueNum;
    return numberInBounds ? value : boundedNum.toString();
  };

  const getSigDigits = (number: string) => {
    if (isIntegerNum.test(number)) return 0;
    const decimalSplit = number.split('.');
    return decimalSplit[decimalSplit.length - 1].length;
  };

  const sigDigitsExceeded = (number: string, sigDigits: number) => {
    return getSigDigits(number) > sigDigits;
  };

  /**
   * Whether the whole text, or what was just pasted, looks like "1,000". A
   * paste ends at the caret, and the old text before it is still there.
   */
  const hasThousandsGroup = (value: string, caret: number) => {
    if (value.search(thousandsGroup) === 0) return true;
    const beforeCaret = value.slice(0, caret);
    const start = beforeCaret.search(thousandsGroup);
    return start >= 0 && textFieldValue.startsWith(beforeCaret.slice(0, start));
  };

  const filterTypes = (value: string, caret: number) => {
    if (allowDecimals === false) {
      value = value.replace('.', '');
    } else if (
      hasOnlyOneComma.test(value) &&
      !hasThousandsGroup(value, caret)
    ) {
      // A comma is the decimal point of many languages. A comma being typed
      // has no digits after it yet, so a thousands group is a paste that can
      // mean 1000 as well as 1: it is refused, as other unreadable text is.
      value = value.replace(',', '.');
    }
    if (allowNegatives === false) value = value.replace('-', '');
    return value;
  };

  const filterValue = (value: string, caret: number) => {
    if (stringIsEmpty(value)) return '';
    value = filterTypes(value, caret);
    if (isFloatNum.test(value) && !sigDigitsExceeded(value, maxSigDigits)) {
      return setMinMaxValue(value);
    }
    return textFieldValue;
  };

  const listeners = (e: eventType) => {
    const input = e.target;
    const typed = input.value;
    const caret = input.selectionEnd ?? typed.length;
    const value = filterValue(typed, caret);
    if (value !== typed) {
      // Written back as it is, this text would move the caret to the end, and
      // the next digit would land there. Keep it before the same digits.
      const digitsAfterCaret = typed.length - caret;
      const newCaret = Math.max(0, value.length - digitsAfterCaret);
      input.value = value;
      input.setSelectionRange(newCaret, newCaret);
    }
    afterChange(value);
  };

  const changeValueWithIncDecButton = (changeAmount: number) => {
    const changedValue = (+textFieldValue + changeAmount).toString();
    afterChange(setMinMaxValue(changedValue));
  };

  const formatValueOnBlur = (e: eventType) => {
    let value = e.target.value;
    if (stringIsEmpty(value) || value === '.') {
      afterChange('');
      return;
    }

    value = setMinMaxValue(value);
    value = removeTrailingZeros(value);
    if (isAllZerosNum.test(value)) value = minValue.toString();

    afterChange(value);
  };

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { onChange, ...noChangeProps } = { ...props };
  return (
    <CustomInput
      {...noChangeProps}
      InputProps={{
        ...props?.InputProps,
        endAdornment: addIconButtons ? (
          <InputAdornment position="end">
            <IconButton
              size="small"
              onClick={() => changeValueWithIncDecButton(1)}
              sx={{
                bgcolor: theme.palette.background.default,
                color: theme.palette.text.primary,
              }}
            >
              <AddIcon
                sx={{
                  color: theme.palette.text.primary,
                }}
              />
            </IconButton>
            <IconButton
              size="small"
              onClick={() => changeValueWithIncDecButton(-1)}
              sx={{
                bgcolor: theme.palette.background.default,
                color: theme.palette.text.primary,
              }}
            >
              <RemoveIcon
                sx={{
                  color: theme.palette.text.primary,
                }}
              />
            </IconButton>
          </InputAdornment>
        ) : (
          <></>
        ),
      }}
      onChange={(e) => listeners(e as eventType)}
      onBlur={(e) => {
        formatValueOnBlur(e as eventType);
      }}
      autoComplete="off"
      value={textFieldValue}
      inputRef={ref}
    />
  );
};

export default BoundedNumericTextField;
