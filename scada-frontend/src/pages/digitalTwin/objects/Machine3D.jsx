import LibraryModel, { isLibraryModel } from './LibraryModel'
import { VARIANTS, modelRotation } from '../twinDoc'
import { SymbolModel } from './SymbolModel'
import { Beacon, SelectionEdges, Tag, pointerHandlers } from './parts'

/** A machine (oven, press, printer…): a body with a status beacon on top. */
export default function Machine3D({ obj, model, tone, note, cycles, selected, onSelect, onObjectDown }) {
  const [w, h, d] = obj.size
  return (
    <group position={obj.position} rotation={modelRotation(obj)} {...pointerHandlers({ obj, onSelect, onObjectDown })}>
      {isLibraryModel(obj) ? (
        <LibraryModel obj={obj} model={model} selected={selected} />
      ) : VARIANTS.some(v => v.type === obj.type && v.key === obj.options?.variant) ? (
        <SymbolModel obj={obj} selected={selected} cycles={cycles} />
      ) : (
        <>
          <mesh>
            <boxGeometry args={[w, h, d]} />
            <meshStandardMaterial color={obj.color ?? '#566a8f'} />
            <SelectionEdges selected={selected} />
          </mesh>
          <mesh position={[0, h / 2 + 0.05, 0]}>
            <boxGeometry args={[w * 0.9, 0.1, d * 0.9]} />
            <meshStandardMaterial color="#8896b3" />
          </mesh>
        </>
      )}
      <Beacon tone={tone} position={[0, h / 2 + 0.25, 0]} />
      <Tag position={[0, h / 2 + 0.8, 0]} label={obj.label} titleSize={obj.options?.titleSize} detail={note} warn={note === 'NO DATA'} />
    </group>
  )
}
